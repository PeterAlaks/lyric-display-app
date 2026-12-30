import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ATTEMPT_LIMIT_COOLDOWN_MS,
  ConnectionManager,
} from '../src/utils/connectionManager.js';

test('connection attempts continue in bounded cycles after the configured attempt limit', () => {
  const manager = new ConnectionManager();
  const clientId = 'output-recovery-test';
  const state = manager.getConnectionState(clientId);
  state.maxAttempts = 2;

  const originalNow = Date.now;
  let now = 1_000_000;
  Date.now = () => now;

  try {
    manager.startConnectionAttempt(clientId);
    manager.recordConnectionFailure(clientId, new Error('offline'));
    manager.startConnectionAttempt(clientId);
    manager.recordConnectionFailure(clientId, new Error('offline'));

    const limited = manager.canAttemptConnection(clientId);
    assert.equal(limited.allowed, false);
    assert.equal(limited.reason, 'attempt_limit_backoff');
    assert.equal(limited.remainingMs, ATTEMPT_LIMIT_COOLDOWN_MS);

    now += ATTEMPT_LIMIT_COOLDOWN_MS;
    manager.globalBackoffState.backoffUntil = null;
    const nextCycle = manager.canAttemptConnection(clientId);
    assert.equal(nextCycle.allowed, true);
    assert.equal(state.attemptCount, 0);
    assert.equal(state.attemptLimitReachedAt, null);
  } finally {
    Date.now = originalNow;
  }
});

test('cleanup and newer attempts invalidate in-flight connection attempts', () => {
  const manager = new ConnectionManager();
  const clientId = 'control-strict-mode-test';

  // React StrictMode: mount starts an attempt, cleanup runs, remount starts another.
  const firstAttempt = manager.startConnectionAttempt(clientId);
  assert.equal(manager.isCurrentAttempt(clientId, firstAttempt), true);

  manager.cleanup(clientId);
  assert.equal(manager.isCurrentAttempt(clientId, firstAttempt), false);

  const secondAttempt = manager.startConnectionAttempt(clientId);
  assert.notEqual(secondAttempt, firstAttempt);
  assert.equal(manager.isCurrentAttempt(clientId, firstAttempt), false);
  assert.equal(manager.isCurrentAttempt(clientId, secondAttempt), true);

  manager.recordConnectionFailure(clientId, new Error('offline'));
  const retryAttempt = manager.startConnectionAttempt(clientId);
  assert.equal(manager.isCurrentAttempt(clientId, secondAttempt), false);
  assert.equal(manager.isCurrentAttempt(clientId, retryAttempt), true);
});
