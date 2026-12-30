/**
 * Cumulative renderer activity counters. The main process samples them with every window
 * memory snapshot, so a session log shows what kept a window busy (persisted-store writes,
 * socket traffic, long main-thread tasks) and not only how much memory it used.
 */

const MAX_TRACKED_SOCKET_EVENTS = 48;
const OTHER_SOCKET_EVENTS = '(other)';

const counters = {
  persistQueued: 0,
  persistWrites: 0,
  persistSkipped: 0,
  persistBytes: 0,
  socketEvents: 0,
  longTasks: 0,
  longTaskMs: 0,
  maxLongTaskMs: 0,
};
const socketEventCounts = new Map();

export const recordPersistQueued = () => {
  counters.persistQueued += 1;
};

export const recordPersistWrite = (bytes = 0) => {
  counters.persistWrites += 1;
  counters.persistBytes += Math.max(0, Number(bytes) || 0);
};

export const recordPersistSkipped = () => {
  counters.persistSkipped += 1;
};

export const recordSocketEvent = (eventName) => {
  counters.socketEvents += 1;
  let name = typeof eventName === 'string' && eventName ? eventName : 'unknown';
  if (!socketEventCounts.has(name) && socketEventCounts.size >= MAX_TRACKED_SOCKET_EVENTS) {
    name = OTHER_SOCKET_EVENTS;
  }
  socketEventCounts.set(name, (socketEventCounts.get(name) || 0) + 1);
};

export const getRuntimeDiagnostics = () => ({
  ...counters,
  longTaskMs: Math.round(counters.longTaskMs),
  maxLongTaskMs: Math.round(counters.maxLongTaskMs),
  topSocketEvents: [...socketEventCounts]
    .sort((left, right) => right[1] - left[1])
    .slice(0, 8)
    .map(([name, count]) => `${name}:${count}`)
    .join(', '),
});

export const installRuntimeDiagnostics = (win = typeof window === 'undefined' ? undefined : window) => {
  if (!win || win.__lyricDisplayRuntimeDiagnostics) return;
  win.__lyricDisplayRuntimeDiagnostics = getRuntimeDiagnostics;

  try {
    const observer = new win.PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        counters.longTasks += 1;
        counters.longTaskMs += entry.duration;
        counters.maxLongTaskMs = Math.max(counters.maxLongTaskMs, entry.duration);
      }
    });
    observer.observe({ type: 'longtask', buffered: true });
  } catch {
    // Long-task timing is Chromium-only; browser sources elsewhere simply report zero.
  }
};
