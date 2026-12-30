import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assignScheduleItemDuration,
  compareSourceSchedule,
  buildScheduleTimeline,
  decodeScheduleLink,
  describeScheduleSourceCheck,
  calculateScheduleItemStartTimes,
  calculateScheduleProjection,
  formatScheduleDurationSummary,
  inferSchedulePosition,
  normalizeScheduleDocument,
  normalizeScheduleSourceUrl,
  parseScheduleDocument,
  parseScheduleText,
  requestScheduleSource,
  resolveActualScheduleStart,
  resolveScheduleOccurrence,
  scheduleContentKey,
  scheduleSourceHost,
  serializeScheduleDocument,
  withOperatorScheduleSettings,
} from '../shared/scheduleUtils.js';

test('schedule parser handles the supplied mixed timed and manual service format', () => {
  const parsed = parseScheduleText(`Tomorrow's service schedule.

1. Opening prayer: Min Joy
2. Praise/worship: 30mins
3. 1st prayer: Min Elect Worship. 4mins
4. 2nd prayer: Min George 4mins
5. Welcome Address/Bible reading: Mama`);

  assert.equal(parsed.schedule.title, "Tomorrow's service schedule");
  assert.equal(parsed.schedule.items.length, 5);
  assert.equal(parsed.schedule.items[0].label, 'Opening prayer: Min Joy');
  assert.equal(parsed.schedule.items[0].timed, false);
  assert.equal(parsed.schedule.items[1].durationMs, 30 * 60_000);
  assert.equal(parsed.schedule.items[2].label, '1st prayer: Min Elect Worship');
  assert.equal(parsed.schedule.items[2].durationMs, 4 * 60_000);
  assert.equal(parsed.stats.manualCount, 2);
});

test('schedule parser accepts flexible minute spacing, casing, and hour combinations', () => {
  const parsed = parseScheduleText(`Service schedule
1. One 4Mins
2. Two 4 minutes
3. Three 4 min
4. Four 4min
5. Five 4  min
6. Six 4  minutes
7. Seven 1 hour
8. Eight 2hrs 30 minutes`);

  assert.deepEqual(
    parsed.schedule.items.map((item) => item.durationMs),
    [4, 4, 4, 4, 4, 4, 60, 150].map((minutes) => minutes * 60_000)
  );
  assert.deepEqual(
    parsed.schedule.items.map((item) => item.label),
    ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight']
  );
});

test('schedule parser does not confuse minister abbreviations with minutes', () => {
  const parsed = parseScheduleText(`Order of service
1. Opening prayer: Min Joy
2. Message: Minister George
3. Response: Min. Ada 5 min`);

  assert.equal(parsed.schedule.items[0].timed, false);
  assert.equal(parsed.schedule.items[1].timed, false);
  assert.equal(parsed.schedule.items[2].durationMs, 5 * 60_000);
  assert.equal(parsed.schedule.items[2].label, 'Response: Min. Ada');
});

test('schedule parser reads Markdown tables and infers durations from consecutive start times', () => {
  const parsed = parseScheduleText(`## Sunday programme

| Time | Item |
| --- | --- |
| 9:00 AM | Welcome |
| 9:15 AM | Worship |
| 10:00 AM | Message |`);

  assert.equal(parsed.schedule.items.length, 3);
  assert.equal(parsed.schedule.eventStartTime, '09:00');
  assert.equal(parsed.schedule.items[0].plannedStartTime, '09:00');
  assert.equal(parsed.schedule.items[0].durationMs, 15 * 60_000);
  assert.equal(parsed.schedule.items[1].durationMs, 45 * 60_000);
  assert.equal(parsed.schedule.items[2].timed, false);
  assert.equal(parsed.stats.inferredDurationCount, 2);
});

test('schedule parser accepts hour-only AM/PM clock ranges', () => {
  const parsed = parseScheduleText(`Event timeline
9 AM - 10 AM Doors open
10 AM - 11:30 AM Main session`);

  assert.equal(parsed.schedule.items[0].plannedStartTime, '09:00');
  assert.equal(parsed.schedule.eventStartTime, '09:00');
  assert.equal(parsed.schedule.items[0].durationMs, 60 * 60_000);
  assert.equal(parsed.schedule.items[1].durationMs, 90 * 60_000);
});

test('schedule parser accepts untimed plain lines after an explicit schedule title', () => {
  const parsed = parseScheduleText(`Order of service
Opening prayer
Worship
Message`);

  assert.deepEqual(parsed.schedule.items.map((item) => item.label), ['Opening prayer', 'Worship', 'Message']);
  assert.equal(parsed.stats.manualCount, 3);
});

test('LyricDisplay schedules round-trip through the versioned document format', () => {
  const serialized = serializeScheduleDocument({
    title: 'Evening Service',
    eventStartTime: '18:00',
    idealEndTime: '20:30',
    indicator: { enabled: true, durationSeconds: 15, label: 'Coming up' },
    items: [
      { id: 'welcome', label: 'Welcome', durationMs: 10 * 60_000, timed: true },
      { id: 'response', label: 'Open response', durationMs: null, timed: false },
    ],
  });
  const schedule = parseScheduleDocument(serialized);

  assert.equal(schedule.format, 'lyricdisplay-schedule');
  assert.equal(schedule.version, 1);
  assert.equal(schedule.eventStartTime, '18:00');
  assert.equal(schedule.idealEndTime, '20:30');
  assert.equal(schedule.items[1].timed, false);
  assert.equal(schedule.indicator.durationSeconds, 15);
  assert.equal(schedule.showGlobalTimeDuringManualItems, true);
});

test('schedule documents can keep the count-up timer visible for manual items', () => {
  const schedule = parseScheduleDocument(serializeScheduleDocument({
    title: 'Manual timer schedule',
    showGlobalTimeDuringManualItems: false,
    items: [{ id: 'response', label: 'Open response', durationMs: null, timed: false }],
  }));

  assert.equal(schedule.showGlobalTimeDuringManualItems, false);
});

test('schedule documents preserve an optional event date only when a start time exists', () => {
  const dated = normalizeScheduleDocument({ eventStartTime: '09:00', eventDate: '2026-07-22' });
  const undated = normalizeScheduleDocument({ eventDate: '2026-07-22' });

  assert.equal(dated.eventDate, '2026-07-22');
  assert.equal(undated.eventDate, '');
  assert.equal(parseScheduleDocument(serializeScheduleDocument({
    ...dated,
    items: [{ label: 'Welcome', durationMs: 60_000 }],
  })).eventDate, '2026-07-22');
});

test('schedule occurrence resolution binds local dates and replaces stale time-only bindings', () => {
  const now = new Date(2026, 6, 22, 10, 30, 0, 0).getTime();
  const today = resolveScheduleOccurrence({ eventStartTime: '09:00', now });
  const dated = resolveScheduleOccurrence({ eventStartTime: '09:00', eventDate: '2026-07-24', now });
  const stale = resolveScheduleOccurrence({
    eventStartTime: '11:00',
    boundStartAt: now - (19 * 60 * 60_000),
    now,
  });
  const nextMorning = new Date(2026, 6, 23, 2, 0, 0, 0).getTime();
  const previousMorningBinding = new Date(2026, 6, 22, 9, 0, 0, 0).getTime();
  const reboundBeforeEvent = resolveScheduleOccurrence({
    eventStartTime: '09:00',
    boundStartAt: previousMorningBinding,
    now: nextMorning,
  });

  assert.equal(new Date(today).getDate(), 22);
  assert.equal(new Date(today).getHours(), 9);
  assert.equal(new Date(dated).getDate(), 24);
  assert.equal(new Date(stale).getDate(), 22);
  assert.equal(new Date(stale).getHours(), 11);
  assert.equal(new Date(reboundBeforeEvent).getDate(), 23);
  assert.equal(new Date(reboundBeforeEvent).getHours(), 9);
});

test('actual start resolution handles overnight events without accepting a future same-day time', () => {
  const scheduled = new Date(2026, 6, 22, 23, 30, 0, 0).getTime();
  const afterMidnight = new Date(2026, 6, 23, 0, 10, 0, 0).getTime();
  const actual = resolveActualScheduleStart('00:05', scheduled, afterMidnight);
  const future = resolveActualScheduleStart(
    '11:00',
    new Date(2026, 6, 22, 9, 0, 0, 0).getTime(),
    new Date(2026, 6, 22, 10, 0, 0, 0).getTime()
  );

  assert.equal(new Date(actual).getDate(), 23);
  assert.equal(new Date(actual).getHours(), 0);
  assert.equal(future, null);
});

test('timeline inference catches an on-time schedule up to the correct item and transition', () => {
  const startAt = new Date(2026, 6, 22, 9, 0, 0, 0).getTime();
  const items = [
    { id: 'welcome', label: 'Welcome', durationMs: 10 * 60_000 },
    { id: 'worship', label: 'Worship', durationMs: 20 * 60_000 },
  ];
  const duringTransition = inferSchedulePosition({
    items,
    scheduledStartAt: startAt,
    actualStartAt: startAt,
    transitionMs: 60_000,
    now: startAt + (10 * 60_000) + 30_000,
  });
  const duringWorship = inferSchedulePosition({
    items,
    scheduledStartAt: startAt,
    actualStartAt: startAt,
    transitionMs: 0,
    now: startAt + (28 * 60_000),
  });

  assert.equal(duringTransition.kind, 'transition');
  assert.equal(duringTransition.suggestedItemIndex, 1);
  assert.equal(duringTransition.remainingMs, 30_000);
  assert.equal(duringWorship.kind, 'item');
  assert.equal(duringWorship.suggestedItemIndex, 1);
  assert.equal(duringWorship.remainingMs, 2 * 60_000);
});

test('timeline inference stops at an unbounded manual item and can resume from a fixed anchor', () => {
  const startAt = new Date(2026, 6, 22, 9, 0, 0, 0).getTime();
  const unbounded = buildScheduleTimeline({
    scheduledStartAt: startAt,
    actualStartAt: startAt,
    items: [
      { id: 'manual', label: 'Open ministry', timed: false, durationMs: null },
      { id: 'message', label: 'Message', durationMs: 20 * 60_000 },
    ],
  });
  const anchored = inferSchedulePosition({
    scheduledStartAt: startAt,
    actualStartAt: startAt,
    now: startAt + (35 * 60_000),
    items: [
      { id: 'manual', label: 'Open ministry', timed: false, durationMs: null },
      { id: 'message', label: 'Message', durationMs: 20 * 60_000, plannedStartTime: '09:30' },
    ],
  });

  assert.equal(unbounded.complete, false);
  assert.equal(unbounded.itemTimings[1], null);
  assert.equal(anchored.kind, 'item');
  assert.equal(anchored.suggestedItemIndex, 1);
  assert.equal(anchored.remainingMs, 15 * 60_000);
});

test('schedule documents reject unsupported future versions instead of down-converting them', () => {
  assert.throws(() => parseScheduleDocument({
    format: 'lyricdisplay-schedule',
    version: 2,
    items: [{ id: 'welcome', label: 'Welcome', durationMs: 60_000 }],
  }), /newer LyricDisplay version/i);
});

test('schedule normalization assigns stable unique ids and safe text defaults', () => {
  const schedule = normalizeScheduleDocument({
    title: '   ',
    indicator: { label: '   ' },
    items: [
      { id: 'duplicate', label: 'First', durationMs: 60_000 },
      { id: 'duplicate', label: 'Second', durationMs: 60_000 },
      { id: 'duplicate-2', label: 'Third', durationMs: 60_000 },
    ],
  });

  assert.equal(schedule.title, 'Service Schedule');
  assert.equal(schedule.indicator.label, 'Next item starts in');
  assert.deepEqual(schedule.items.map((item) => item.id), ['duplicate', 'duplicate-2', 'duplicate-2-2']);
  assert.equal(new Set(schedule.items.map((item) => item.id)).size, schedule.items.length);
});

test('derived item starts include transitions and stop after a manual item', () => {
  const starts = calculateScheduleItemStartTimes({
    eventStartTime: '23:50',
    transitionMs: 2 * 60_000,
    items: [
      { label: 'Welcome', durationMs: 10 * 60_000, timed: true },
      { label: 'Open ministry', durationMs: null, timed: false },
      { label: 'Message', durationMs: 20 * 60_000, timed: true },
    ],
  });

  assert.deepEqual(starts, ['23:50', '00:02', '']);
});

test('schedule projections identify minimum finish estimates when manual items remain', () => {
  const now = new Date('2026-07-20T10:00:00Z').getTime();
  const projection = calculateScheduleProjection({
    now,
    items: [
      { label: 'Timed', durationMs: 30 * 60_000, timed: true },
      { label: 'Manual', durationMs: null, timed: false },
      { label: 'Timed 2', durationMs: 15 * 60_000, timed: true },
    ],
    transitionMs: 5_000,
    idealEndAt: now + (40 * 60_000),
  });

  assert.equal(projection.knownRemainingMs, 45 * 60_000);
  assert.equal(projection.transitionRemainingMs, 10_000);
  assert.equal(projection.manualItemCount, 1);
  assert.equal(projection.isEstimate, true);
  assert.equal(projection.status, 'behind');
});

test('schedule projections remain unconfigured when no ideal end is set', () => {
  const now = new Date('2026-07-20T10:00:00Z').getTime();

  for (const idealEndAt of [null, undefined, '']) {
    const projection = calculateScheduleProjection({
      now,
      items: [{ label: 'Timed', durationMs: 30 * 60_000, timed: true }],
      idealEndAt,
      idealEndTime: '',
    });

    assert.equal(projection.projectedEndAt, now + (30 * 60_000));
    assert.equal(projection.idealEndAt, null);
    assert.equal(projection.varianceMs, null);
    assert.equal(projection.status, 'unconfigured');
  }
});

test('schedule projections normalize fractional active indexes to an existing item', () => {
  const now = 1_000_000;
  const projection = calculateScheduleProjection({
    now,
    active: true,
    activeIndex: 1.75,
    currentRemainingMs: 30_000,
    items: [
      { id: 'first', label: 'First', durationMs: 60_000 },
      { id: 'second', label: 'Second', durationMs: 60_000 },
      { id: 'third', label: 'Third', durationMs: 60_000 },
    ],
  });

  assert.equal(projection.remainingItemCount, 2);
  assert.equal(projection.knownRemainingMs, 90_000);
});

test('manual schedule items can be given a duration without touching the rest of the schedule', () => {
  const items = normalizeScheduleDocument({
    items: [
      { id: 'welcome', label: 'Welcome', durationMs: 5 * 60_000 },
      { id: 'sermon', label: 'Sermon', timed: false, notes: 'Pastor' },
    ],
  }).items;

  const updated = assignScheduleItemDuration(items, 'sermon', 30 * 60_000);
  assert.deepEqual(updated[1], { ...items[1], timed: true, durationMs: 30 * 60_000 });
  assert.equal(updated[0], items[0]);
  assert.equal(items[1].timed, false, 'the original list is not mutated');

  assert.equal(assignScheduleItemDuration(items, 'welcome', 10 * 60_000), null, 'timed items keep their own duration controls');
  assert.equal(assignScheduleItemDuration(items, 'missing', 10 * 60_000), null);
  assert.equal(assignScheduleItemDuration(items, 'sermon', 0), null);
  assert.equal(assignScheduleItemDuration(items, 'sermon', Number.NaN), null);
  assert.equal(assignScheduleItemDuration(items, 'sermon', 48 * 60 * 60_000)[1].durationMs, 24 * 60 * 60_000);
});

test('schedule duration summaries keep fractional minutes instead of rounding them up', () => {
  assert.equal(formatScheduleDurationSummary(4 * 60_000), '4m');
  assert.equal(formatScheduleDurationSummary(3.5 * 60_000), '3m 30s');
  assert.equal(formatScheduleDurationSummary(3.75 * 60_000), '3m 45s');
  assert.equal(formatScheduleDurationSummary(3.99 * 60_000), '3m 59s');
  assert.equal(formatScheduleDurationSummary(0.5 * 60_000), '30s');
  assert.equal(formatScheduleDurationSummary(90 * 60_000), '1h 30m');
  assert.equal(formatScheduleDurationSummary(60.5 * 60_000), '1h 30s');
  assert.equal(formatScheduleDurationSummary(120 * 60_000), '2h');
  assert.equal(formatScheduleDurationSummary(0), '0m');
  assert.equal(formatScheduleDurationSummary(null), '0m');
});

const encodeLinkData = (value) => Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
const linkedSchedule = {
  format: 'lyricdisplay-schedule',
  version: 1,
  title: 'Celebration Service – Ọpẹ́',
  eventDate: '2026-11-29',
  eventStartTime: '07:00',
  items: [
    { id: 's1-opening-prayer', label: 'Opening Prayer', durationMinutes: 1, timed: true, notes: 'Pst. Onoja Solomon', plannedStartTime: '07:00' },
    { id: 's1-the-word', label: 'The Word', durationMinutes: null, timed: false, notes: '', plannedStartTime: '' },
  ],
};

test('schedule links decode the schedule and report which settings the sender chose', () => {
  const imported = decodeScheduleLink(`lyricdisplay://import-schedule?data=${encodeLinkData(linkedSchedule)}`);
  assert.equal(imported.schedule.title, 'Celebration Service – Ọpẹ́');
  assert.equal(imported.schedule.eventStartTime, '07:00');
  assert.equal(imported.schedule.items[0].durationMs, 60_000);
  assert.equal(imported.schedule.items[1].timed, false);
  assert.deepEqual(imported.settings, []);

  const withSettings = decodeScheduleLink(`lyricdisplay-dev://import-schedule?data=${encodeLinkData({ ...linkedSchedule, autoStartNext: false, indicator: { enabled: false } })}`);
  assert.deepEqual(withSettings.settings.sort(), ['autoStartNext', 'indicator']);
});

test('schedule links reject missing, malformed, oversized, and foreign payloads', () => {
  assert.throws(() => decodeScheduleLink('lyricdisplay://import-schedule'), /does not contain a schedule/);
  assert.throws(() => decodeScheduleLink('lyricdisplay://import-schedule?data=***'), /could not be read/);
  assert.throws(() => decodeScheduleLink(`lyricdisplay://import-schedule?data=${'A'.repeat(40_000)}`), /too large/);
  assert.throws(
    () => decodeScheduleLink(`lyricdisplay://import-schedule?data=${encodeLinkData({ format: 'other', items: [{ label: 'x' }] })}`),
    /not a LyricDisplay schedule/
  );
  assert.throws(() => decodeScheduleLink(`lyricdisplay://import-schedule?data=${encodeLinkData({ ...linkedSchedule, items: [] })}`), /any items/);
});

test('imported schedules keep the operator automation settings the sender left out', () => {
  const current = normalizeScheduleDocument({
    title: 'Last week',
    idealEndTime: '10:30',
    autoStartNext: false,
    showGlobalClockDuringPause: true,
    indicator: { enabled: true, durationSeconds: 30, label: 'Up next in' },
    items: [{ label: 'Old item', durationMinutes: 5 }],
  });
  const imported = decodeScheduleLink(`lyricdisplay://import-schedule?data=${encodeLinkData(linkedSchedule)}`);
  const merged = withOperatorScheduleSettings(imported.schedule, current, imported.settings);
  assert.equal(merged.title, 'Celebration Service – Ọpẹ́');
  assert.equal(merged.items.length, 2);
  assert.equal(merged.autoStartNext, false);
  assert.equal(merged.showGlobalClockDuringPause, true);
  assert.deepEqual(merged.indicator, { enabled: true, durationSeconds: 30, label: 'Up next in' });
  // The ideal end belongs to the old service, not to the operator.
  assert.equal(merged.idealEndTime, '');

  const chosen = decodeScheduleLink(`lyricdisplay://import-schedule?data=${encodeLinkData({ ...linkedSchedule, autoStartNext: true })}`);
  assert.equal(withOperatorScheduleSettings(chosen.schedule, current, chosen.settings).autoStartNext, true);
});

test('schedule content keys change with the running order, not with automation settings', () => {
  const base = normalizeScheduleDocument(linkedSchedule);
  assert.equal(scheduleContentKey(base), scheduleContentKey({ ...base, autoStartNext: false, updatedAt: 'later' }));
  assert.notEqual(scheduleContentKey(base), scheduleContentKey({ ...base, items: base.items.slice(0, 1) }));
  assert.notEqual(scheduleContentKey(base), scheduleContentKey({ ...base, eventStartTime: '09:00' }));
});

test('local edits to a loaded schedule do not make an unchanged source look updated', () => {
  const source = normalizeScheduleDocument(linkedSchedule);
  const receivedKey = scheduleContentKey(source);
  const manualItem = source.items.find((item) => !item.timed);
  const edited = { ...source, items: assignScheduleItemDuration(source.items, manualItem.id, 10 * 60_000) };

  assert.equal(compareSourceSchedule(source, source, receivedKey), 'loaded');
  assert.equal(compareSourceSchedule(source, edited, receivedKey), 'edited');
  assert.equal(compareSourceSchedule(source, { ...edited, title: 'Renamed here' }, receivedKey), 'edited');

  // The source itself changing is still an update, with or without local edits.
  const republished = { ...source, eventStartTime: '09:00' };
  assert.equal(compareSourceSchedule(republished, source, receivedKey), 'changed');
  assert.equal(compareSourceSchedule(republished, edited, receivedKey), 'changed');
  // Nothing received yet: only the loaded content can be compared.
  assert.equal(compareSourceSchedule(source, source, ''), 'loaded');
  assert.equal(compareSourceSchedule(source, { title: 'Made here', items: [] }, ''), 'changed');
});

test('schedule sources must be https, or http on this computer', () => {
  assert.equal(normalizeScheduleSourceUrl(' https://example.org/api/schedule '), 'https://example.org/api/schedule');
  assert.equal(normalizeScheduleSourceUrl('http://localhost:3000/api/schedule'), 'http://localhost:3000/api/schedule');
  assert.throws(() => normalizeScheduleSourceUrl('http://example.org/api'), /https/);
  assert.throws(() => normalizeScheduleSourceUrl('https://user:secret@example.org/api'), /sign-in details/);
  assert.throws(() => normalizeScheduleSourceUrl('file:///C:/schedule.ldsch'), /https/);
  assert.throws(() => normalizeScheduleSourceUrl(''), /address/);
});

test('schedule source requests send the token and classify each response', async () => {
  const calls = [];
  const respond = (status, body = '') => async (url, options) => {
    calls.push({ url, options });
    return new Response(status === 204 ? null : body, { status });
  };
  const url = 'https://example.org/api/lyricdisplay/schedule';

  const found = await requestScheduleSource({ url, token: 'vc_secret', fetchImpl: respond(200, JSON.stringify(linkedSchedule)) });
  assert.equal(found.status, 'ok');
  assert.equal(found.schedule.items.length, 2);
  assert.deepEqual(found.settings, []);
  assert.equal(calls[0].options.headers.Authorization, 'Bearer vc_secret');
  assert.equal(calls[0].options.redirect, 'error');

  assert.equal((await requestScheduleSource({ url, token: 't', fetchImpl: respond(204) })).status, 'none');
  assert.equal((await requestScheduleSource({ url, token: 't', fetchImpl: respond(401) })).status, 'unauthorized');
  assert.equal((await requestScheduleSource({ url, token: 't', fetchImpl: respond(404) })).status, 'error');
  assert.equal((await requestScheduleSource({ url, token: 't', fetchImpl: respond(200, '{"format":"lyricdisplay-schedule","items":[]}') })).status, 'error');
  assert.equal((await requestScheduleSource({ url, token: 't', fetchImpl: async () => { throw new TypeError('fetch failed'); } })).status, 'offline');
});

test('schedule source checks read as one status line, with problems marked for attention', () => {
  const at = new Date(2026, 10, 29, 8, 42).getTime();
  const time = () => '8:42 AM';
  assert.deepEqual(describeScheduleSourceCheck(null, time), { tone: 'idle', text: 'Not checked yet' });
  assert.deepEqual(
    describeScheduleSourceCheck({ at, status: 'ok', title: 'Celebration Service – First Service', itemCount: 12 }, time),
    { tone: 'ok', text: 'Last checked 8:42 AM · Celebration Service – First Service (12 items)' }
  );
  assert.deepEqual(describeScheduleSourceCheck({ at, status: 'ok', title: 'Vigil', itemCount: 1 }, time).text, 'Last checked 8:42 AM · Vigil (1 item)');
  assert.deepEqual(describeScheduleSourceCheck({ at, status: 'none' }, time), { tone: 'ok', text: 'Last checked 8:42 AM · nothing published for today' });
  assert.deepEqual(describeScheduleSourceCheck({ at, status: 'unauthorized' }, time), { tone: 'error', text: 'Last checked 8:42 AM · the access token was refused' });
  assert.deepEqual(describeScheduleSourceCheck({ at, status: 'offline' }, time), { tone: 'warn', text: 'Last checked 8:42 AM · couldn’t reach it' });
  assert.deepEqual(describeScheduleSourceCheck({ at, status: 'error', message: 'The schedule source answered 500' }, time), { tone: 'warn', text: 'Last checked 8:42 AM · The schedule source answered 500' });
});

test('schedule source hosts name where an offered schedule came from', () => {
  assert.equal(scheduleSourceHost('https://victorycityyenagoa.org/api/lyricdisplay/schedule'), 'victorycityyenagoa.org');
  assert.equal(scheduleSourceHost('http://localhost:3000/api/schedule'), 'localhost:3000');
  assert.equal(scheduleSourceHost('not a url'), '');
});
