// src/hooks/useSocket.js
import { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { io } from 'socket.io-client';
import useAuth from './useAuth';
import { resolveBackendOrigin } from '../utils/network';
import useSocketEvents from './useSocketEvents';
import { connectionManager, getAdvancedSettings } from '../utils/connectionManager';
import { logDebug, logError, logWarn } from '../utils/logger';
import { recordSocketEvent } from '../utils/runtimeDiagnostics';

const LONG_BACKOFF_WARNING_MS = 4000;
const createClientInstanceId = (role) => {
  const randomId = globalThis.crypto?.randomUUID?.()
    || `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  return `${String(role || 'client').slice(0, 24)}:${randomId}`;
};

const useSocket = (role = 'output', options = {}) => {
  const { enabled = true, preview = false, purpose = role } = options;
  const socketRef = useRef(null);
  const reconnectTimeoutRef = useRef(null);
  const heartbeatIntervalRef = useRef(null);
  const cleanupTimeoutRef = useRef(null);

  const [connectionStatus, setConnectionStatus] = useState('disconnected');
  const clientId = useMemo(() => createClientInstanceId(role), [role]);

  const {
    authStatus,
    setAuthStatus,
    ensureValidToken,
    refreshAuthToken,
    clearAuthToken,
  } = useAuth();

  const {
    registerAuthenticatedHandlers,
  } = useSocketEvents(role, purpose);

  const getClientType = useCallback(() => {
    if (role.startsWith('output')) return role;
    if (role === 'stage') return 'stage';
    if (window.electronAPI) return 'desktop';
    if (/Android|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)) {
      return 'mobile';
    }
    return 'web';
  }, [role]);

  const getSocketUrl = useCallback(() => resolveBackendOrigin(), []);

  const startHeartbeat = useCallback(() => {
    if (heartbeatIntervalRef.current) {
      clearInterval(heartbeatIntervalRef.current);
    }

    const settings = getAdvancedSettings();
    heartbeatIntervalRef.current = setInterval(() => {
      if (socketRef.current && socketRef.current.connected) {
        socketRef.current.emit('heartbeat');
      }
    }, settings.heartbeatInterval);
  }, []);

  const stopHeartbeat = useCallback(() => {
    if (heartbeatIntervalRef.current) {
      clearInterval(heartbeatIntervalRef.current);
      heartbeatIntervalRef.current = null;
    }
  }, []);

  const emitBackoffWarning = useCallback((detail) => {
    if (typeof window === 'undefined') return;
    try {
      window.dispatchEvent(new CustomEvent('connection-backoff-warning', { detail }));
    } catch (error) {
      logDebug('Failed to dispatch connection backoff warning', error);
    }
  }, []);

  const clearBackoffWarning = useCallback(() => {
    if (typeof window === 'undefined') return;
    try {
      window.dispatchEvent(new CustomEvent('connection-backoff-clear'));
    } catch (error) {
      logDebug('Failed to clear connection backoff warning', error);
    }
  }, []);

  const handleAuthError = useCallback((errorMessage, dispatchEvent = true) => {
    setAuthStatus('failed');
    clearAuthToken();

    if (dispatchEvent && errorMessage) {
      window.dispatchEvent(new CustomEvent('auth-error', {
        detail: { message: errorMessage },
      }));
    }
  }, [clearAuthToken, setAuthStatus]);

  const cleanupSocket = useCallback(() => {
    return new Promise((resolve) => {
      if (!socketRef.current) {
        resolve();
        return;
      }

      const socket = socketRef.current;
      socketRef.current = null;

      const cleanupTimeout = setTimeout(() => {
        logWarn(`Socket cleanup timeout for ${clientId}`);
        resolve();
      }, 2000);

      try {
        socket.removeAllListeners();

        if (socket.connected) {
          socket.on('disconnect', () => {
            clearTimeout(cleanupTimeout);
            resolve();
          });
          socket.disconnect();
        } else {
          clearTimeout(cleanupTimeout);
          resolve();
        }
      } catch (error) {
        logError('Socket cleanup error:', error);
        clearTimeout(cleanupTimeout);
        resolve();
      }
    });
  }, [clientId]);

  const disposeCurrentSocket = useCallback((socket, reason) => {
    if (!socket || socketRef.current !== socket) {
      return false;
    }

    socketRef.current = null;
    stopHeartbeat();

    try {
      socket.removeAllListeners();
      socket.disconnect();
    } catch (error) {
      logError(`Socket dispose error (${clientId}, ${reason}):`, error);
    }

    return true;
  }, [clientId, stopHeartbeat]);

  const connectSocketInternal = useCallback(async () => {
    if (!enabled) {
      return;
    }
    const canConnect = connectionManager.canAttemptConnection(clientId);

    if (!canConnect.allowed) {
      if (canConnect.reason === 'already_connecting') {
        logDebug('Connection already in progress for ' + clientId);
        return;
      }

      if (canConnect.reason !== 'global_backoff'
        && canConnect.reason !== 'client_backoff'
        && canConnect.reason !== 'attempt_limit_backoff') {
        logDebug('Connection attempt blocked for ' + clientId + ' (' + canConnect.reason + ')');
        clearBackoffWarning();
        return;
      }

      const state = connectionManager.getConnectionState(clientId);
      const retryDelay = canConnect.remainingMs || Math.max(0, state.backoffUntil ? state.backoffUntil - Date.now() : 1000);

      if (retryDelay >= LONG_BACKOFF_WARNING_MS) {
        emitBackoffWarning({
          scope: canConnect.reason === 'global_backoff' ? 'global' : 'client',
          remainingMs: retryDelay,
          reason: canConnect.reason,
          clientId,
          attempts: state.attemptCount,
          timestamp: Date.now(),
        });
      } else {
        clearBackoffWarning();
      }

      logDebug('Scheduling retry for ' + clientId + ' in ' + retryDelay + 'ms due to ' + canConnect.reason);

      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
      }
      reconnectTimeoutRef.current = setTimeout(() => {
        connectSocketInternal();
      }, retryDelay);
      return;
    }

    clearBackoffWarning();

    // A superseded attempt (StrictMode cleanup, forced reconnect, retry) must not open a socket.
    const attempt = connectionManager.startConnectionAttempt(clientId);
    const isStaleAttempt = () => !connectionManager.isCurrentAttempt(clientId, attempt);

    try {
      setAuthStatus('authenticating');
      setConnectionStatus('connecting');

      const clientType = getClientType();

      let token;
      try {
        token = await ensureValidToken(clientType);
      } catch (tokenError) {
        logError('Token acquisition failed:', tokenError);
        throw tokenError;
      }
      if (isStaleAttempt()) return;

      if (!token) {
        throw new Error('Authentication token was not provided');
      }

      const socketUrl = getSocketUrl();
      logDebug(`Connecting socket to: ${socketUrl} (${clientId})`);

      await cleanupSocket();
      if (isStaleAttempt()) return;

      const settings = getAdvancedSettings();
      const socketOptions = {
        transports: ['websocket', 'polling'],
        timeout: settings.connectionTimeout,
        reconnection: false,
        forceNew: true,
        auth: { token, preview: Boolean(preview), purpose, instanceId: clientId },
      };

      socketRef.current = io(socketUrl, socketOptions);

      if (socketRef.current) {
        const socket = socketRef.current;
        const resolvedClientType = getClientType();
        const isDesktopApp = resolvedClientType === 'desktop';
        socket.onAny(recordSocketEvent);

        const handleConnect = () => {
          logDebug(`Socket connected successfully: ${clientId}`);
          connectionManager.recordConnectionSuccess(clientId);
          setConnectionStatus('connected');
          setAuthStatus('authenticated');
          startHeartbeat();
        };

        const handleConnectError = (error) => {
          logError(`Socket connection error (${clientId}):`, error);
          if (error?.data?.code === 'OUTPUT_UNAVAILABLE') {
            window.dispatchEvent?.(new CustomEvent('output-route-unavailable', {
              detail: { output: error.data.output || resolvedClientType },
            }));
            setConnectionStatus('disconnected');
            disposeCurrentSocket(socket, 'output_unavailable');
            return;
          }
          connectionManager.recordConnectionFailure(clientId, error);
          if (error?.message?.includes('Authentication') || error?.message?.includes('token')) {
            handleAuthError(error.message, false);
          }
          setConnectionStatus('error');
          disposeCurrentSocket(socket, 'connect_error');
          scheduleRetry();
        };

        const handleDisconnect = (reason) => {
          logDebug(`Socket disconnected (${clientId}): ${reason}`);
          setConnectionStatus('disconnected');
          stopHeartbeat();

          if (reason !== 'io client disconnect') {
            disposeCurrentSocket(socket, `disconnect:${reason}`);
            scheduleRetry();
          }
        };

        socket.on('connect', handleConnect);
        socket.on('connect_error', handleConnectError);
        socket.on('disconnect', handleDisconnect);

        registerAuthenticatedHandlers({
          socket,
          clientType: resolvedClientType,
          isDesktopApp,
          reconnectTimeoutRef,
          startHeartbeat,
          stopHeartbeat,
          setConnectionStatus,
          requestReconnect: () => connectSocketInternal(),
          handleAuthError,
        });
      }

    } catch (error) {
      if (isStaleAttempt()) return;
      logError(`Socket connection failed (${clientId}):`, error);
      connectionManager.recordConnectionFailure(clientId, error);
      setAuthStatus('failed');
      setConnectionStatus('error');
      scheduleRetry();
    }
  }, [
    clientId,
    getClientType,
    ensureValidToken,
    getSocketUrl,
    registerAuthenticatedHandlers,
    startHeartbeat,
    stopHeartbeat,
    handleAuthError,
    setAuthStatus,
    setConnectionStatus,
    cleanupSocket,
    disposeCurrentSocket,
    emitBackoffWarning,
    clearBackoffWarning,
    enabled,
    preview,
    purpose
  ]);

  const scheduleRetry = useCallback(() => {
    if (!enabled) return;
    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current);
    }

    const canConnect = connectionManager.canAttemptConnection(clientId);

    if (!canConnect.allowed) {
      if (canConnect.reason === 'already_connecting') {
        logDebug('Connection already in progress for ' + clientId);
        return;
      }

      if (canConnect.reason !== 'global_backoff'
        && canConnect.reason !== 'client_backoff'
        && canConnect.reason !== 'attempt_limit_backoff') {
        logDebug('Connection attempt blocked for ' + clientId + ' (' + canConnect.reason + ')');
        clearBackoffWarning();
        return;
      }

      const state = connectionManager.getConnectionState(clientId);
      const retryDelay = canConnect.remainingMs || Math.max(0, state.backoffUntil ? state.backoffUntil - Date.now() : 1000);

      if (retryDelay >= LONG_BACKOFF_WARNING_MS) {
        emitBackoffWarning({
          scope: canConnect.reason === 'global_backoff' ? 'global' : 'client',
          remainingMs: retryDelay,
          reason: canConnect.reason,
          clientId,
          attempts: state.attemptCount,
          timestamp: Date.now(),
        });
      } else {
        clearBackoffWarning();
      }

      logDebug('Scheduling retry for ' + clientId + ' in ' + retryDelay + 'ms due to ' + canConnect.reason);

      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
      }
      reconnectTimeoutRef.current = setTimeout(() => {
        connectSocketInternal();
      }, retryDelay);
      return;
    }

    clearBackoffWarning();

    const state = connectionManager.getConnectionState(clientId);
    const delay = state.backoffUntil ? Math.max(0, state.backoffUntil - Date.now()) : 1000;

    logDebug('Scheduling retry for ' + clientId + ' in ' + delay + 'ms');
    reconnectTimeoutRef.current = setTimeout(() => {
      connectSocketInternal();
    }, delay);
  }, [clientId, connectSocketInternal, clearBackoffWarning, emitBackoffWarning, enabled]);

  const connectSocket = useCallback(connectSocketInternal, [connectSocketInternal]);

  useEffect(() => {
    return () => {
      clearBackoffWarning();
    };
  }, [clearBackoffWarning]);

  useEffect(() => {
    if (!enabled) {
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
      }
      if (cleanupTimeoutRef.current) {
        clearTimeout(cleanupTimeoutRef.current);
      }

      stopHeartbeat();
      connectionManager.cleanup(clientId);

      cleanupSocket().then(() => {
        logDebug(`Socket cleanup completed for ${clientId}`);
      });
      return;
    }

    const staggerDelay = role === 'control' ? 0 : role === 'output1' ? 500 : role === 'output2' ? 1000 : 1500;

    const startConnection = setTimeout(() => {
      connectSocket();
    }, staggerDelay);

    return () => {
      clearTimeout(startConnection);

      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
      }
      if (cleanupTimeoutRef.current) {
        clearTimeout(cleanupTimeoutRef.current);
      }

      stopHeartbeat();
      connectionManager.cleanup(clientId);

      cleanupSocket().then(() => {
        logDebug(`Socket cleanup completed for ${clientId}`);
      });
    };
  }, [connectSocket, stopHeartbeat, clientId, role, cleanupSocket, enabled]);

  const createEmitFunction = useCallback((eventName) => {
    return (...args) => {
      if (!enabled) {
        return false;
      }
      if (!socketRef.current || !socketRef.current.connected) {
        logWarn(`Cannot emit ${eventName} - socket not connected (${clientId})`);
        return false;
      }

      if (authStatus !== 'authenticated') {
        logWarn(`Cannot emit ${eventName} - not authenticated (status: ${authStatus}, ${clientId})`);
        return false;
      }

      socketRef.current.emit(eventName, ...args);
      logDebug(`Emitted ${eventName} from ${clientId}:`, ...args);
      return true;
    };
  }, [authStatus, clientId, enabled]);

  const rawEmitLineUpdate = useMemo(() => createEmitFunction('lineUpdate'), [createEmitFunction]);

  const emitLineUpdate = useCallback((value) => {
    const payload = (value && typeof value === 'object' && !Array.isArray(value))
      ? ('index' in value ? value : { index: value })
      : { index: value };
    return rawEmitLineUpdate(payload);
  }, [rawEmitLineUpdate]);

  const emitLyricsLoad = useCallback(createEmitFunction('lyricsLoad'), [createEmitFunction]);
  const rawEmitStyleUpdate = useMemo(() => createEmitFunction('styleUpdate'), [createEmitFunction]);
  const rawEmitOutputMetrics = useMemo(() => createEmitFunction('outputMetrics'), [createEmitFunction]);

  const emitStyleUpdate = useCallback((outputOrPayload, maybeSettings) => {
    if (outputOrPayload && typeof outputOrPayload === 'object' && !Array.isArray(outputOrPayload)) {
      if ('output' in outputOrPayload && 'settings' in outputOrPayload) {
        return rawEmitStyleUpdate(outputOrPayload);
      }
    }

    return rawEmitStyleUpdate({
      output: outputOrPayload,
      settings: maybeSettings,
    });
  }, [rawEmitStyleUpdate]);

  const emitOutputMetrics = useCallback((output, metrics) => {
    return rawEmitOutputMetrics({ output, metrics });
  }, [rawEmitOutputMetrics]);

  const emitOutputToggle = useCallback(createEmitFunction('outputToggle'), [createEmitFunction]);
  const emitSetlistAdd = useCallback(createEmitFunction('setlistAdd'), [createEmitFunction]);
  const emitSetlistRemove = useCallback(createEmitFunction('setlistRemove'), [createEmitFunction]);
  const emitSetlistLoad = useCallback(createEmitFunction('setlistLoad'), [createEmitFunction]);
  const emitRequestSetlist = useCallback(createEmitFunction('requestSetlist'), [createEmitFunction]);
  const emitSetlistClear = useCallback(createEmitFunction('setlistClear'), [createEmitFunction]);

  const forceReconnect = useCallback(() => {
    logDebug(`Force reconnecting ${clientId}...`);
    connectionManager.cleanup(clientId);

    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current);
    }

    cleanupSocket().then(() => {
      setConnectionStatus('disconnected');
      setAuthStatus('pending');
      clearBackoffWarning();
      setTimeout(() => {
        connectSocket();
      }, 100);
    });
  }, [clientId, cleanupSocket, connectSocket, clearBackoffWarning, setAuthStatus]);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return undefined;

    const recoverConnection = () => {
      if (connectionStatus === 'connected' || connectionStatus === 'connecting') return;
      forceReconnect();
    };
    const recoverWhenVisible = () => {
      if (document.visibilityState === 'visible') recoverConnection();
    };

    window.addEventListener('online', recoverConnection);
    window.addEventListener('pageshow', recoverConnection);
    document.addEventListener('visibilitychange', recoverWhenVisible);
    return () => {
      window.removeEventListener('online', recoverConnection);
      window.removeEventListener('pageshow', recoverConnection);
      document.removeEventListener('visibilitychange', recoverWhenVisible);
    };
  }, [connectionStatus, enabled, forceReconnect]);

  return {
    socket: enabled ? socketRef.current : null,
    emitLineUpdate,
    emitLyricsLoad,
    emitStyleUpdate,
    emitOutputToggle,
    emitSetlistAdd,
    emitSetlistRemove,
    emitSetlistLoad,
    emitRequestSetlist,
    emitSetlistClear,
    emitOutputMetrics,
    connectionStatus,
    authStatus,
    forceReconnect,
    refreshAuthToken,
    isConnected: enabled && connectionStatus === 'connected',
    isAuthenticated: enabled && authStatus === 'authenticated',
    connectionStats: connectionManager.getStats(),
  };
};

export default useSocket;
