// src/utils/connectionManager.js - Centralized connection management for sockets
import { logDebug, logWarn } from './logger.js';

// Default settings - can be overridden by user preferences
let advancedSettings = {
  connectionTimeout: 10000,
  heartbeatInterval: 30000,
  maxConnectionAttempts: 10,
};

export const ATTEMPT_LIMIT_COOLDOWN_MS = 30000;

/**
 * Load advanced settings from user preferences
 * Called on app startup
 */
export async function loadAdvancedSettings() {
  try {
    if (window.electronAPI?.preferences?.getAdvancedSettings) {
      const result = await window.electronAPI.preferences.getAdvancedSettings();
      if (result.success && result.settings) {
        advancedSettings = {
          ...advancedSettings,
          ...result.settings,
        };
        logDebug('Loaded advanced settings:', advancedSettings);
      }
    }
  } catch (error) {
    logWarn('Failed to load advanced settings:', error);
  }
}

/**
 * Get current advanced settings
 */
export function getAdvancedSettings() {
  return { ...advancedSettings };
}

export class ConnectionManager {
  constructor() {
    this.connections = new Map();
    this.attemptSequence = 0;
    this.globalBackoffState = {
      failureCount: 0,
      lastFailureTime: null,
      backoffUntil: null,
    };
  }

  calculateBackoff(attemptCount, baseDelay = 100) {
    const maxDelay = 30000;
    const exponential = Math.min(baseDelay * Math.pow(2, attemptCount), maxDelay);
    const jitter = Math.random() * 0.3 * exponential;
    return Math.floor(exponential + jitter);
  }

  getGlobalBackoffRemaining() {
    if (!this.globalBackoffState.backoffUntil) {
      return 0;
    }
    const remaining = this.globalBackoffState.backoffUntil - Date.now();
    if (remaining <= 0) {
      this.globalBackoffState.backoffUntil = null;
      return 0;
    }
    return remaining;
  }

  shouldGloballyDelay() {
    const remaining = this.getGlobalBackoffRemaining();
    if (remaining > 0) {
      logDebug(`Global backoff active, ${remaining}ms remaining`);
      return true;
    }
    return false;
  }

  recordGlobalFailure() {
    this.globalBackoffState.failureCount += 1;
    this.globalBackoffState.lastFailureTime = Date.now();

    if (this.globalBackoffState.failureCount >= 3) {
      const delay = this.calculateBackoff(this.globalBackoffState.failureCount - 3, 2000);
      this.globalBackoffState.backoffUntil = Date.now() + delay;
      logWarn(`Applied global connection backoff: ${delay}ms`);
    }
  }

  recordGlobalSuccess() {
    if (this.globalBackoffState.failureCount > 0) {
      logDebug(`Global connection success, resetting failure count from ${this.globalBackoffState.failureCount}`);
    }
    this.globalBackoffState.failureCount = 0;
    this.globalBackoffState.backoffUntil = null;
    this.globalBackoffState.lastFailureTime = null;
  }

  getConnectionState(clientId) {
    if (!this.connections.has(clientId)) {
      this.connections.set(clientId, {
        status: 'disconnected',
        attemptCount: 0,
        lastAttemptTime: null,
        backoffUntil: null,
        connectionPromise: null,
        maxAttempts: advancedSettings.maxConnectionAttempts,
        isConnecting: false,
        attemptLimitReachedAt: null,
      });
    }
    return this.connections.get(clientId);
  }

  canAttemptConnection(clientId) {
    const globalRemaining = this.getGlobalBackoffRemaining();
    if (globalRemaining > 0) {
      return { allowed: false, reason: 'global_backoff', remainingMs: globalRemaining };
    }

    const state = this.getConnectionState(clientId);

    if (state.attemptCount >= state.maxAttempts) {
      const now = Date.now();
      state.attemptLimitReachedAt ||= now;
      const remainingMs = Math.max(0, ATTEMPT_LIMIT_COOLDOWN_MS - (now - state.attemptLimitReachedAt));
      if (remainingMs > 0) {
        return { allowed: false, reason: 'attempt_limit_backoff', remainingMs };
      }

      logWarn(`Connection attempt cycle exhausted for ${clientId}; starting a new retry cycle`);
      state.attemptCount = 0;
      state.attemptLimitReachedAt = null;
      state.backoffUntil = null;
    }

    if (state.isConnecting) {
      return { allowed: false, reason: 'already_connecting', remainingMs: 0 };
    }

    const clientRemaining = state.backoffUntil ? Math.max(0, state.backoffUntil - Date.now()) : 0;
    if (clientRemaining > 0) {
      return { allowed: false, reason: 'client_backoff', remainingMs: clientRemaining };
    }

    return { allowed: true, reason: null, remainingMs: 0 };
  }

  startConnectionAttempt(clientId) {
    const state = this.getConnectionState(clientId);

    state.isConnecting = true;
    state.attemptCount += 1;
    state.lastAttemptTime = Date.now();

    const backoffDelay = this.calculateBackoff(state.attemptCount - 1);
    state.backoffUntil = Date.now() + backoffDelay;
    this.attemptSequence += 1;
    state.currentAttempt = this.attemptSequence;

    logDebug(`Starting connection attempt ${state.attemptCount} for ${clientId}, next attempt in ${backoffDelay}ms`);
    return state.currentAttempt;
  }

  // An attempt is superseded once a newer attempt starts or its client state is cleaned up,
  // e.g. when React StrictMode unmounts the effect that started it.
  isCurrentAttempt(clientId, attempt) {
    return this.connections.get(clientId)?.currentAttempt === attempt;
  }

  recordConnectionSuccess(clientId) {
    const state = this.getConnectionState(clientId);

    state.status = 'connected';
    state.attemptCount = 0;
    state.attemptLimitReachedAt = null;
    state.backoffUntil = null;
    state.isConnecting = false;
    state.connectionPromise = null;

    this.recordGlobalSuccess();
    logDebug(`Connection successful for ${clientId}`);
  }

  recordConnectionFailure(clientId, error) {
    const state = this.getConnectionState(clientId);

    state.status = 'disconnected';
    state.isConnecting = false;
    state.connectionPromise = null;

    this.recordGlobalFailure();
    logWarn(`Connection failed for ${clientId}: ${error?.message || error}`);
  }

  cleanup(clientId) {
    if (!this.connections.has(clientId)) {
      return;
    }

    const state = this.connections.get(clientId);
    state.isConnecting = false;
    state.connectionPromise = null;
    this.connections.delete(clientId);
    logDebug(`Cleaned up connection state for ${clientId}`);

    if (this.connections.size === 0) {
      if (this.globalBackoffState.failureCount > 0 || this.globalBackoffState.backoffUntil) {
        logDebug('No remaining clients, clearing global backoff state');
      }
      this.globalBackoffState.failureCount = 0;
      this.globalBackoffState.backoffUntil = null;
      this.globalBackoffState.lastFailureTime = null;
    }
  }

  getStats() {
    const globalRemaining = this.getGlobalBackoffRemaining();
    const globalBackoffActive = globalRemaining > 0;

    const stats = {
      totalClients: this.connections.size,
      globalFailures: this.globalBackoffState.failureCount,
      globalBackoffActive,
      globalBackoffRemainingMs: globalRemaining,
      globalBackoffUntil: this.globalBackoffState.backoffUntil,
      lastFailureTime: this.globalBackoffState.lastFailureTime,
      clients: {},
    };

    this.connections.forEach((state, clientId) => {
      const remaining = state.backoffUntil ? Math.max(0, state.backoffUntil - Date.now()) : 0;
      stats.clients[clientId] = {
        status: state.status,
        attempts: state.attemptCount,
        isConnecting: state.isConnecting,
        backoffRemaining: remaining,
        lastAttemptTime: state.lastAttemptTime,
        nextAttemptAt: state.backoffUntil,
        attemptLimitReachedAt: state.attemptLimitReachedAt,
      };
    });

    return stats;
  }

  reset() {
    this.connections.clear();
    this.globalBackoffState = {
      failureCount: 0,
      lastFailureTime: null,
      backoffUntil: null,
    };
    logDebug('Connection manager reset');
  }
}

export const connectionManager = new ConnectionManager();

if (typeof window !== 'undefined') {
  window.connectionManager = connectionManager;
  if (!window.__connectionManagerUnloadAttached) {
    window.addEventListener('beforeunload', () => {
      try {
        connectionManager.reset();
      } catch (error) {
        logDebug('Failed to reset connection manager on unload', error);
      }
    });
    window.__connectionManagerUnloadAttached = true;
  }
}
