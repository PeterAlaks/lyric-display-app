import { appendActionLog } from './actionLog.js';
import { REALTIME_EVENTS } from '../../shared/apiContractRegistry.js';
import { state } from './state.js';
import { evaluateCommandSafety } from '../../shared/commandSafetyPolicy.js';

const LIVE_SAFETY_BLOCK_REASON = 'Live safety mode is active. Secondary controllers can only change lyric lines.';

export function getLiveSafetySnapshot() {
  return {
    enabled: Boolean(state.liveSafety?.enabled),
    updatedAt: state.liveSafety?.updatedAt || null,
    updatedBy: state.liveSafety?.updatedBy || null,
  };
}

export function setLiveSafety(enabled, actor = {}) {
  state.liveSafety = {
    enabled: Boolean(enabled),
    updatedAt: Date.now(),
    updatedBy: {
      clientType: actor.clientType || null,
      deviceId: actor.deviceId || null,
      sessionId: actor.sessionId || null,
    },
  };

  return getLiveSafetySnapshot();
}

export function blockIfLiveSafety({ io, socket, clientType, deviceId, sessionId, action, reason = LIVE_SAFETY_BLOCK_REASON }) {
  const decision = evaluateCommandSafety({
    action,
    // In Dock Mode the local dock stands in for the desktop control panel.
    source: socket?.userData?.isPrimaryController ? 'desktop' : clientType,
    liveSafetyEnabled: Boolean(state.liveSafety?.enabled),
  });
  if (decision.allowed) {
    return false;
  }

  const payload = {
    action,
    reason,
    liveSafety: getLiveSafetySnapshot(),
    timestamp: Date.now(),
  };

  socket.emit(REALTIME_EVENTS.liveSafetyBlocked, payload);
  appendActionLog(io, {
    type: 'safety',
    label: 'Live safety blocked action',
    detail: `${action || 'Action'} blocked for ${clientType || 'secondary'} controller`,
    actor: {
      clientType,
      deviceId: deviceId || socket?.userData?.deviceId,
      sessionId: sessionId || socket?.userData?.sessionId,
    },
    target: action,
    metadata: { reason },
  });
  return true;
}
