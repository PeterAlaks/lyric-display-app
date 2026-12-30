import { useCallback, useEffect, useRef, useState } from 'react';
import { logDebug, logError, logWarn } from '../utils/logger';
import { readSecureToken, writeSecureToken, clearSecureToken } from '../utils/secureTokenStore';
import { resolveBackendOrigin } from '../utils/network';
import { getUrlParam, requiresJoinCode } from '../utils/clientType';
import { readDockRuntime, resolveDockSignIn } from '../utils/lyricDisplayDock';
import {
  readPersistentStorageItem,
  removePersistentStorageItem,
  writePersistentStorageItem,
} from '../utils/persistentStorage';

const LOCKOUT_STORAGE_KEY = 'lyric_display_join_code_lock_until';
const SECURE_TOKEN_READ_TIMEOUT_MS = 3000;
const AUTH_REQUEST_TIMEOUT_MS = 5000;

const withTimeout = (promise, timeoutMs, message) => {
  let timeoutId = null;
  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(message)), timeoutMs);
  });

  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timeoutId) clearTimeout(timeoutId);
  });
};

const fetchAuth = async (url, options = {}) => {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), AUTH_REQUEST_TIMEOUT_MS);

  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw new Error(`Authentication request timed out after ${AUTH_REQUEST_TIMEOUT_MS}ms`);
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
};

class AuthService {
  constructor() {
    this.token = null;
    this.tokenExpiry = null;
    this.refreshPromise = null;
    this.serverValidated = false;
    this.joinCodeRequest = null;
    this.joinCodeTimer = null;
    this.tokenRequestPromise = null;
    this.lastClientType = null;
    this.lockoutUntil = null;
    this.waitingForAdminKey = false;
    this.adminKeyAvailablePromise = null;
    this.dockTokenIsLocal = false;
    this.rejectedDockJoinCode = null;
  }

  getServerUrl() {
    return resolveBackendOrigin();
  }

  generateDeviceId() {
    const stored = readPersistentStorageItem('lyric_display_device_id');
    if (stored) return stored;

    const deviceId = `device_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    writePersistentStorageItem('lyric_display_device_id', deviceId);
    return deviceId;
  }

  generateSessionId() {
    return `session_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  getJoinCodeFromURL() {
    if (typeof window === 'undefined') return null;

    try {
      const joinCode = getUrlParam('joinCode');

      if (joinCode && /^\d{6}$/.test(joinCode.trim())) {
        return joinCode.trim();
      }
    } catch (error) {
      logWarn('Failed to parse join code from URL:', error);
    }

    return null;
  }

  requiresJoinCode(clientType) {
    return requiresJoinCode(clientType);
  }

  getStoredJoinCode() {
    const stored = readPersistentStorageItem('lyric_display_join_code');
    if (!stored) return null;

    const trimmed = stored.trim();
    if (!trimmed) {
      this.clearStoredJoinCode();
      return null;
    }

    return trimmed;
  }

  storeJoinCode(code) {
    if (typeof code === 'string' && code.trim()) {
      const normalized = code.trim();
      writePersistentStorageItem('lyric_display_join_code', normalized);
      if (typeof window !== 'undefined' && window.dispatchEvent) {
        window.dispatchEvent(new CustomEvent('join-code-updated', { detail: { joinCode: normalized } }));
      }
    }
  }

  clearStoredJoinCode() {
    removePersistentStorageItem('lyric_display_join_code');
    if (typeof window !== 'undefined' && window.dispatchEvent) {
      window.dispatchEvent(new CustomEvent('join-code-updated', { detail: { joinCode: null } }));
    }
  }

  alertAdminKeyRequired(rawMessage) {
    if (typeof window === 'undefined') return;
    const normalized = typeof rawMessage === 'string'
      ? rawMessage.replace(/^ADMIN_KEY_REQUIRED:\s*/, '').trim()
      : '';
    const message = normalized || 'Administrator key is required to authenticate this desktop client.';
    const detail = {
      message,
      isProduction: !import.meta.env.DEV,
      timestamp: Date.now()
    };
    window.dispatchEvent(new CustomEvent('admin-key-required', { detail }));
    window.dispatchEvent(new CustomEvent('admin-key-error', { detail }));
    window.dispatchEvent(new CustomEvent('auth-error', { detail: { message } }));
  }

  waitForAdminKeyAvailability(timeoutMs = 120000) {
    if (typeof window === 'undefined' || !window.electronAPI?.onAdminKeyAvailable) {
      return Promise.resolve(false);
    }

    if (this.adminKeyAvailablePromise) {
      return this.adminKeyAvailablePromise;
    }

    this.waitingForAdminKey = true;

    this.adminKeyAvailablePromise = new Promise((resolve) => {
      let settled = false;
      let unsubscribe;
      let timerId;

      const settle = (result) => {
        if (settled) return;
        settled = true;
        if (typeof unsubscribe === 'function') {
          try {
            unsubscribe();
          } catch {
          }
        }
        if (timerId) {
          clearTimeout(timerId);
          timerId = null;
        }
        this.adminKeyAvailablePromise = null;
        this.waitingForAdminKey = false;
        resolve(result);
      };

      try {
        unsubscribe = window.electronAPI.onAdminKeyAvailable(() => {
          logDebug('Admin key availability event received');
          settle(true);
        });
      } catch (error) {
        logWarn('Failed to subscribe to admin key availability events:', error);
        settle(false);
        return;
      }

      if (timeoutMs > 0) {
        timerId = setTimeout(() => {
          logWarn('Timed out waiting for admin key availability event');
          settle(false);
        }, timeoutMs);
        if (timerId && typeof timerId.unref === 'function') {
          timerId.unref();
        }
      }
    });

    return this.adminKeyAvailablePromise;
  }

  async handleAdminKeyRequired(message) {
    this.alertAdminKeyRequired(message);
    logWarn('Admin key required for desktop authentication; awaiting availability');
    const available = await this.waitForAdminKeyAvailability();
    if (!available) {
      logWarn('Admin key was not provided before timeout');
      return false;
    }
    logDebug('Admin key became available, retrying token request');
    return true;
  }

  getActiveLockout() {
    if (typeof window === 'undefined') return null;
    const raw = readPersistentStorageItem(LOCKOUT_STORAGE_KEY);
    if (!raw) {
      this.lockoutUntil = null;
      return null;
    }
    const unlockAt = Number(raw);
    if (!Number.isFinite(unlockAt)) {
      this.clearLockout();
      return null;
    }
    const remaining = unlockAt - Date.now();
    if (remaining <= 0) {
      this.clearLockout();
      return null;
    }
    this.lockoutUntil = unlockAt;
    return { retryAfterMs: remaining, unlockAt };
  }

  setLockout(retryAfterMs) {
    if (typeof window === 'undefined') return null;
    const duration = Math.max(0, Number(retryAfterMs) || 0);
    if (duration <= 0) {
      this.clearLockout();
      return null;
    }
    const unlockAt = Date.now() + duration;
    writePersistentStorageItem(LOCKOUT_STORAGE_KEY, String(unlockAt));
    this.lockoutUntil = unlockAt;
    return unlockAt;
  }

  clearLockout() {
    if (typeof window === 'undefined') return;
    removePersistentStorageItem(LOCKOUT_STORAGE_KEY);
    this.lockoutUntil = null;
    this.waitingForAdminKey = false;
    this.adminKeyAvailablePromise = null;
  }

  async persistToken(payload) {
    const persistence = writeSecureToken(payload);
    if (typeof window !== 'undefined' && window.electronAPI) {
      persistence.catch((error) => {
        logWarn('Failed to persist authentication token:', error);
      });
      return;
    }
    await persistence;
  }

  async promptForJoinCode(reason = 'missing', options = {}) {
    if (typeof window === 'undefined' || !window.dispatchEvent) {
      return null;
    }

    let prefill = '';
    let lockInfo = null;

    if (typeof options === 'string') {
      prefill = options;
    } else if (options && typeof options === 'object') {
      prefill = typeof options.prefill === 'string' ? options.prefill : '';
      lockInfo = options.lockInfo || null;
    }

    if (this.joinCodeRequest) {
      return this.joinCodeRequest;
    }

    let storedLock = this.getActiveLockout();

    if (reason === 'locked') {
      const candidateMs = Number(lockInfo?.retryAfterMs);
      if (Number.isFinite(candidateMs) && candidateMs > 0) {
        this.setLockout(candidateMs);
        storedLock = this.getActiveLockout();
      } else if (Number.isFinite(candidateMs) && candidateMs <= 0) {
        this.clearLockout();
        storedLock = null;
      }
      if (storedLock) {
        lockInfo = { retryAfterMs: storedLock.retryAfterMs };
      } else if (Number.isFinite(candidateMs)) {
        lockInfo = { retryAfterMs: Math.max(0, candidateMs) };
      } else {
        lockInfo = null;
      }
      prefill = '';
    } else if (storedLock) {
      reason = 'locked';
      lockInfo = { retryAfterMs: storedLock.retryAfterMs };
      prefill = '';
    }

    this.joinCodeRequest = new Promise((resolve) => {
      let settled = false;
      const settle = (value) => {
        if (settled) return;
        settled = true;
        this.joinCodeRequest = null;
        if (this.joinCodeTimer) {
          clearTimeout(this.joinCodeTimer);
          this.joinCodeTimer = null;
        }
        if (typeof value === 'string') {
          resolve(value.trim() || null);
        } else {
          resolve(null);
        }
      };

      const detail = {
        reason,
        prefill,
        lockInfo,
        resolve: (value) => settle(value),
      };

      try {
        window.dispatchEvent(new CustomEvent('request-join-code', { detail }));
      } catch (error) {
        logWarn('Failed to dispatch join code request modal:', error);
        settle(null);
        return;
      }

      const timeoutMs = lockInfo?.retryAfterMs
        ? Math.max(Number(lockInfo.retryAfterMs) + 1000, 1000)
        : 60000;

      this.joinCodeTimer = setTimeout(() => settle(null), timeoutMs);
    });

    return this.joinCodeRequest;
  }

  async ensureObsDockToken() {
    const runtime = await readDockRuntime(this.getServerUrl());
    if (!runtime.ready) {
      // Tokens end with the launch that issued them. Presenting an old one only delays reconnecting.
      this.token = null;
      this.tokenExpiry = null;
      throw new Error('LyricDisplay is not running');
    }

    if (this.isTokenValid() && !this.needsRefresh() && this.lastClientType === 'obsDock'
      && this.dockTokenIsLocal === runtime.localAuth) {
      return this.token;
    }

    const deviceId = this.generateDeviceId();
    if (!runtime.localAuth && await this.loadStoredToken('obsDock') && this.isTokenValid()) {
      if (await this.validateToken(this.token)) {
        this.dockTokenIsLocal = false;
        return this.token;
      }
      this.clearStoredToken();
    }

    const signIn = resolveDockSignIn({
      runtime,
      linkedJoinCode: this.getJoinCodeFromURL(),
      storedJoinCode: this.getStoredJoinCode(),
      rejectedJoinCode: this.rejectedDockJoinCode,
    });
    if (signIn.method === 'none') throw new Error('JOIN_CODE_REQUIRED: LyricDisplay is not in Dock Mode');
    const isLocal = signIn.method === 'local';
    if (!isLocal && this.getActiveLockout()) throw new Error('Too many invalid join code attempts');

    const response = await fetchAuth(`${this.getServerUrl()}/api/auth/${isLocal ? 'obs-dock/token' : 'token'}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId,
        sessionId: this.generateSessionId(),
        ...(isLocal ? {} : { clientType: 'obsDock', joinCode: signIn.joinCode }),
      }),
    });

    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      if (!isLocal && response.status === 403) {
        // Sending a refused code again would only lead to a lockout.
        this.rejectedDockJoinCode = signIn.joinCode;
        this.clearStoredJoinCode();
      } else if (response.status === 423) {
        this.setLockout(payload?.retryAfterMs);
      }
      throw new Error(payload?.error || `Dock sign-in failed (HTTP ${response.status})`);
    }

    const data = await response.json();
    this.token = data.token;
    this.tokenExpiry = Date.now() + (this.parseExpiryTime(data.expiresIn) * 1000);
    this.lastClientType = 'obsDock';
    this.dockTokenIsLocal = isLocal;
    this.serverValidated = true;
    this.clearLockout();
    if (!isLocal) {
      this.storeJoinCode(signIn.joinCode);
      await this.persistToken({ clientType: 'obsDock', deviceId, token: this.token, expiresAt: this.tokenExpiry });
    }
    return this.token;
  }

  async requestToken(clientType = 'web') {
    if (this.tokenRequestPromise) {
      return this.tokenRequestPromise;
    }

    this.tokenRequestPromise = (async () => {
      try {
        const deviceId = this.generateDeviceId();
        const sessionId = this.generateSessionId();

        const baseBody = {
          clientType,
          deviceId,
          sessionId
        };

        if (clientType === 'desktop') {
          if (window.electronAPI?.getDesktopJWT) {
            const jwt = await withTimeout(
              window.electronAPI.getDesktopJWT({ deviceId, sessionId }),
              AUTH_REQUEST_TIMEOUT_MS,
              `Desktop token request timed out after ${AUTH_REQUEST_TIMEOUT_MS}ms`
            );
            if (jwt) {
              this.token = jwt;
              this.tokenExpiry = Date.now() + (this.parseExpiryTime('7d') * 1000);
              this.lastClientType = clientType;
              await this.persistToken({ clientType, deviceId, token: this.token, expiresAt: this.tokenExpiry });
              return this.token;
            }
          }

          logWarn('Desktop JWT minting through Electron failed; raw administrator keys are not exposed to renderers');
        }

        const requiresJoinCode = this.requiresJoinCode(clientType);
        let joinCode = null;

        if (requiresJoinCode) {
          const urlJoinCode = this.getJoinCodeFromURL();
          if (urlJoinCode) {
            joinCode = urlJoinCode;
            this.storeJoinCode(joinCode);
            logDebug('Join code obtained from URL parameter');
          } else {
            joinCode = this.getStoredJoinCode();
          }
        }

        while (true) {
          const requestBody = { ...baseBody };

          if (requiresJoinCode) {
            if (!joinCode) {
              joinCode = await this.promptForJoinCode('missing');
            }

            if (!joinCode) {
              throw new Error('JOIN_CODE_REQUIRED: Join code was not provided');
            }

            this.storeJoinCode(joinCode);
            requestBody.joinCode = joinCode;
          }

          let response;
          try {
            response = await fetchAuth(`${this.getServerUrl()}/api/auth/token`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
              },
              body: JSON.stringify(requestBody)
            });
          } catch (networkError) {
            logError('Token request failed:', networkError);
            throw new Error('Token request failed');
          }

          if (!response.ok) {
            let errorPayload = null;

            try {
              errorPayload = await response.json();
            } catch {
              errorPayload = null;
            }

            const message = errorPayload?.error || 'Token request failed';

            if (response.status === 403 && message.includes('Admin access key')) {
              const shouldRetryAdminKey = await this.handleAdminKeyRequired('ADMIN_KEY_REQUIRED: ' + message);
              if (shouldRetryAdminKey) {
                continue;
              }
              throw new Error('ADMIN_KEY_REQUIRED: ' + message);
            }

            if (requiresJoinCode) {
              if (response.status === 403 && message.includes('Join code')) {
                this.clearStoredJoinCode();
                joinCode = await this.promptForJoinCode('invalid');
                if (!joinCode) {
                  throw new Error('JOIN_CODE_REQUIRED: Join code was not provided');
                }
                continue;
              }

              if (response.status === 423) {
                const retryAfterMs = Number(errorPayload?.retryAfterMs) || 0;
                this.setLockout(retryAfterMs);
                this.clearStoredJoinCode();
                await this.promptForJoinCode('locked', { lockInfo: { retryAfterMs } });
                joinCode = null;
                continue;
              }
            }

            throw new Error(message);
          }

          const data = await response.json();
          this.token = data.token;
          this.tokenExpiry = Date.now() + (this.parseExpiryTime(data.expiresIn) * 1000);

          this.lastClientType = clientType;
          await this.persistToken({ clientType, deviceId, token: this.token, expiresAt: this.tokenExpiry });
          this.serverValidated = true;
          this.clearLockout();

          logDebug(`Authentication token obtained for ${clientType} client`);
          return this.token;
        }
      } catch (error) {
        const message = error?.message || String(error);
        if (message.startsWith('ADMIN_KEY_REQUIRED:')) {
          this.alertAdminKeyRequired(message);
        }
        throw error;
      }
    })();
    try {
      return await this.tokenRequestPromise;
    } finally {
      this.tokenRequestPromise = null;
    }
  }

  async validateToken(token) {
    if (!token) return false;

    try {
      const response = await fetchAuth(`${this.getServerUrl()}/api/auth/validate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ token })
      });

      if (!response.ok) {
        return false;
      }

      const data = await response.json();
      return !!data.valid;
    } catch (error) {
      logError('Token validation request failed:', error);
      return false;
    }
  }

  async refreshToken() {
    if (this.refreshPromise) {
      return this.refreshPromise;
    }

    if (!this.token) {
      throw new Error('No token to refresh');
    }

    this.refreshPromise = (async () => {
      try {
        const response = await fetchAuth(`${this.getServerUrl()}/api/auth/refresh`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            token: this.token
          })
        });

        if (!response.ok) {
          const error = await response.json();
          throw new Error(error.error || 'Token refresh failed');
        }

        const data = await response.json();
        const resolvedClientType = data.clientType || this.lastClientType;
        this.token = data.token;
        this.tokenExpiry = Date.now() + (this.parseExpiryTime(data.expiresIn) * 1000);
        this.lastClientType = resolvedClientType;
        const deviceId = this.generateDeviceId();
        await this.persistToken({ clientType: resolvedClientType, deviceId, token: this.token, expiresAt: this.tokenExpiry });
        this.serverValidated = true;

        logDebug('Authentication token refreshed');
        return this.token;
      } finally {
        this.refreshPromise = null;
      }
    })();

    return this.refreshPromise;
  }

  async loadStoredToken(clientType = 'web') {
    const deviceId = this.generateDeviceId();

    try {
      const stored = await withTimeout(
        readSecureToken({ clientType, deviceId }),
        SECURE_TOKEN_READ_TIMEOUT_MS,
        `Secure token read timed out after ${SECURE_TOKEN_READ_TIMEOUT_MS}ms`
      );
      if (!stored?.token) {
        return false;
      }

      const expiresAt = typeof stored.expiresAt === 'number' ? stored.expiresAt : null;
      if (expiresAt && Date.now() >= (expiresAt - 60000)) {
        await clearSecureToken({ clientType, deviceId });
        return false;
      }

      this.token = stored.token;
      this.tokenExpiry = expiresAt;
      this.lastClientType = stored.clientType || clientType || this.lastClientType;
      return true;
    } catch (error) {
      logWarn('Failed to load stored token:', error);
      return false;
    }
  }

  clearStoredToken() {
    const deviceId = this.generateDeviceId();
    const clientType = this.lastClientType || 'web';

    clearSecureToken({ clientType, deviceId }).catch((error) => {
      logWarn('Failed to clear secure token store:', error);
    });

    this.token = null;
    this.tokenExpiry = null;
    this.serverValidated = false;
    this.lastClientType = null;
  }

  isTokenValid() {
    return this.token && Date.now() < (this.tokenExpiry - 60000);
  }

  needsRefresh() {
    if (!this.token || !this.tokenExpiry) return false;
    return Date.now() > (this.tokenExpiry - 5 * 60 * 1000);
  }

  parseExpiryTime(expiresIn) {
    if (typeof expiresIn === 'number') return expiresIn;
    if (typeof expiresIn === 'string') {
      const match = expiresIn.match(/^(\d+)([smhd])$/);
      if (match) {
        const value = parseInt(match[1]);
        const unit = match[2];
        const multipliers = { s: 1, m: 60, h: 3600, d: 86400 };
        return value * (multipliers[unit] || 3600);
      }
    }
    return 3600;
  }

  async ensureValidToken(clientType = 'web') {
    if (clientType === 'obsDock') {
      if (!this.tokenRequestPromise) {
        this.tokenRequestPromise = this.ensureObsDockToken().finally(() => {
          this.tokenRequestPromise = null;
        });
      }
      return this.tokenRequestPromise;
    }

    const hasStoredToken = await this.loadStoredToken(clientType);
    if (!hasStoredToken || !this.isTokenValid()) {
      return await this.requestToken(clientType);
    }

    if (!this.serverValidated) {
      const stillValid = await this.validateToken(this.token);
      if (!stillValid) {
        logWarn('Stored token failed server validation, requesting new token');
        this.clearStoredToken();
        return await this.requestToken(clientType);
      }
      this.serverValidated = true;
    }

    if (this.needsRefresh()) {
      try {
        return await this.refreshToken();
      } catch (error) {
        logDebug('Token refresh failed, requesting new token');
        this.clearStoredToken();
        return await this.requestToken(clientType);
      }
    }

    return this.token;
  }
}

const authServiceInstance = new AuthService();

const useAuth = () => {
  const authServiceRef = useRef(authServiceInstance);

  const [authStatus, setAuthStatus] = useState('pending');

  const ensureValidToken = useCallback(async (clientType = 'web') => {
    return authServiceRef.current.ensureValidToken(clientType);
  }, []);

  const refreshAuthToken = useCallback(async () => {
    try {
      await authServiceRef.current.refreshToken();
      logDebug('Token refreshed successfully');
      return true;
    } catch (error) {
      logError('Token refresh failed:', error);
      setAuthStatus('failed');
      return false;
    }
  }, []);

  const clearAuthToken = useCallback(() => {
    authServiceRef.current.clearStoredToken();
  }, []);


  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handleAdminKeyRequired = () => {
      setAuthStatus('admin-key-required');
    };
    window.addEventListener('admin-key-required', handleAdminKeyRequired);
    return () => {
      window.removeEventListener('admin-key-required', handleAdminKeyRequired);
    };
  }, [setAuthStatus]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const api = window.electronAPI;
    if (!api?.onAdminKeyAvailable) return undefined;
    const unsubscribe = api.onAdminKeyAvailable(() => {
      setAuthStatus((prev) => (prev === 'admin-key-required' ? 'authenticating' : prev));
    });
    return () => {
      if (typeof unsubscribe === 'function') {
        unsubscribe();
      }
    };
  }, [setAuthStatus]);

  return {
    authStatus,
    setAuthStatus,
    ensureValidToken,
    refreshAuthToken,
    clearAuthToken,
  };
};

export default useAuth;
