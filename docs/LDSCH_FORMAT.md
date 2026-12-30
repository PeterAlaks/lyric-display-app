# LyricDisplay Schedule Format (.ldsch)

A `.ldsch` file is a UTF-8 JSON timer schedule: the running order Timer Control counts down, with optional automation settings. LyricDisplay writes it from the Schedule wizard (**Download**) and reads it from the wizard, by opening the file from the operating system, from a schedule link, or from a schedule source.

The reference implementation is [`shared/scheduleUtils.js`](../shared/scheduleUtils.js) (`normalizeScheduleDocument`, `parseScheduleDocument`, `decodeScheduleLink`, `requestScheduleSource`), and [`tests/schedule-utils.test.js`](../tests/schedule-utils.test.js) is the conformance suite. Change both together.

## Example

```json
{
  "format": "lyricdisplay-schedule",
  "version": 1,
  "title": "Celebration Service – First Service",
  "eventDate": "2026-11-29",
  "eventStartTime": "07:00",
  "items": [
    { "id": "s1-opening-prayer", "label": "Opening Prayer", "durationMinutes": 1, "notes": "Pst. Onoja Solomon", "plannedStartTime": "07:00" },
    { "id": "s1-praise-worship", "label": "Praise/Worship", "durationMinutes": 30, "notes": "Choir" },
    { "id": "s1-the-word", "label": "The Word", "timed": false }
  ]
}
```

## Fields

| Field | Type | Meaning |
| --- | --- | --- |
| `format` | string | `"lyricdisplay-schedule"`. Optional when reading; any other value is rejected. |
| `version` | integer | `1`. A higher version asks for a newer LyricDisplay. |
| `title` | string | Up to 160 characters. Defaults to "Service Schedule". |
| `eventStartTime` | `"HH:MM"` | 24-hour start of the first item. Falls back to the first item's `plannedStartTime`. |
| `eventDate` | `"YYYY-MM-DD"` | The day of the event. Kept only with a start time. Without it, the start time means the next time that clock time comes round. |
| `idealEndTime` | `"HH:MM"` | Target finish, used for the "on track / behind" projection. |
| `items` | array | 1–100 items, in order. More than 100 are cut to the first 100. |

Each item:

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Up to 96 characters, unique within the schedule (duplicates get `-2`, `-3`…). Keep ids stable between versions of the same schedule: when a schedule is replaced while it runs, the item on now keeps running only if its id is still there. |
| `label` (or `title`) | string | Up to 160 characters. Required. |
| `durationMs` or `durationMinutes` | number | Length of a timed item (1 second to 24 hours). |
| `timed` | boolean | `false` for an item with no set length: the timer waits for the operator to move on. An item without a positive duration is untimed. |
| `notes` | string | Up to 500 characters, for the operator: shown on Timer Control's Next Schedule Item card, never projected. |
| `plannedStartTime` | `"HH:MM"` | Anchors the item to a clock time. Leave it empty except where a fixed time matters (for example the first item of a second service): the timeline leaves a gap before an anchor, and items that would overlap it produce a warning. |

### Automation settings

These are optional. When a schedule arrives from a link or a schedule source, any setting it leaves out keeps the operator's current value, so another app doesn't reset the operator's choices. `idealEndTime` is never carried over from the previous schedule.

| Field | Default | Meaning |
| --- | --- | --- |
| `autoStartNext` | `true` | Start the next item when one ends. |
| `indicator` | `{ "enabled": true, "durationSeconds": 10, "label": "Next item starts in" }` | Countdown shown between items. |
| `showGlobalTimeDuringManualItems` | `true` | Show the clock during untimed items. |
| `showGlobalClockDuringPause` | `false` | Show the clock while paused. |
| `notificationsEnabled` | `true` | System notifications for timing alerts. |

## Schedule links

Another app on the same computer can hand a schedule to LyricDisplay with a link:

```text
lyricdisplay://import-schedule?data=<base64url of the UTF-8 JSON document>
```

- `data` is base64url without padding, at most 24,000 characters (about 17 KB of JSON; Windows limits the whole command line to 32,767 characters).
- LyricDisplay opens Timer Control and asks **Load**, **Review** (the Schedule wizard on its Review step) or **Cancel**. A link never changes the schedule by itself.
- While a schedule runs, loading keeps the item on now if its `id` is in the new schedule. Otherwise the new schedule waits for the next run.
- Links are ignored in headless (OBS dock) mode. Development builds use `lyricdisplay-dev://`.
- The first time a browser opens the link it asks whether to open LyricDisplay. Choosing "Always allow" for the site makes later sends one click.

## Schedule sources

A schedule source is an HTTPS address that returns the current schedule. Set it in Timer Control → **Schedule source** (the cloud icon), with an access token if the source needs one. The token is kept in the system credential store and never shown again. Plain `http://` is accepted only for `localhost`.

Timer Control asks the source three seconds after it opens, every five minutes, and when its window regains focus (at most once a minute). It only asks while Timer Control is open.

**Save** checks the address and token first: a refused token or an error is shown in the window and nothing is saved. When the source simply can't be reached (no internet), the details are saved and Timer Control keeps trying. After saving, a toast confirms it and the source is checked straight away, so the operator sees the outcome: the schedule offered, "Already loaded", or "Nothing published for today yet".

Once saved, the window shows the latest check ("Last checked 8:42 AM · Celebration Service – First Service (12 items)") and offers **Check now**, which fetches and offers the schedule even if it was declined with Not now or edited in Timer Control since it loaded, and **Remove**. Editing the address or pasting a new token brings back **Test** and **Save**. The cloud icon is coloured by the latest check, like the auth and projection icons: green when it worked, amber when the source couldn't be reached or answered with an error, rose when the token was refused. A refused token also raises one toast (not one every five minutes) until it works again; other failures stay quiet apart from the icon.

```http
GET <address>
Accept: application/json
Authorization: Bearer <token>
```

| Response | Meaning |
| --- | --- |
| `200` with a `.ldsch` document | The current schedule. |
| `204` | Nothing scheduled right now. |
| `401` / `403` | The token was refused. |
| Anything else | An error, shown by **Test** in the Schedule source window. |

Redirects are refused, and a response larger than 1 MB is rejected. When the source's schedule differs from the loaded one as it was received (compared by title, date, start time and items; not settings or timestamps), Timer Control offers it with **Load**, **Review** or **Not now**, naming the source's host ("from example.org"). Edits made in Timer Control, such as giving a manual item a time, don't count as a difference. "Not now" hides that version until the source changes it. While a schedule runs, only a schedule with the same title (an update to the running service) is offered; a different service waits until the run ends.
