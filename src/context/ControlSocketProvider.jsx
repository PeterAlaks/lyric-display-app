import React, { createContext, useContext, useRef, useState, useEffect, useCallback, useMemo } from 'react';
import { io } from 'socket.io-client';
import useAuth from '../hooks/useAuth';
import { resolveBackendOrigin } from '../utils/network';
import useSocketEvents from '../hooks/useSocketEvents';
import { connectionManager } from '../utils/connectionManager';
import { logDebug, logError, logWarn } from '../utils/logger';
import { getRequestedControllerClientType } from '../utils/clientType';
import { readDockRuntime, shouldReconnectDock } from '../utils/lyricDisplayDock';
import {
    CONTROL_COMMAND_INTENTS,
    shouldNotifyRejectedControlCommand,
} from '../../shared/commandSafetyPolicy.js';
import useLyricsStore from './LyricsStore';
import { writePersistentStorageItem } from '../utils/persistentStorage';
import { recordSocketEvent } from '../utils/runtimeDiagnostics';

const ControlSocketContext = createContext(null);

export const useControlSocket = () => {
    const context = useContext(ControlSocketContext);
    if (!context) {
        throw new Error('useControlSocket must be used within ControlSocketProvider');
    }
    return context;
};

export const useOptionalControlSocket = () => useContext(ControlSocketContext);

const LONG_BACKOFF_WARNING_MS = 4000;
const OBS_DOCK_RECOVERY_POLL_MS = 2500;
const CURRENT_STATE_READY_TIMEOUT_MS = 15000;
const DOCK_SONG_SAVE_TIMEOUT_MS = 12000;
const getStartupClock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const clearCachedOutputPresence = () => {
    useLyricsStore.getState().resetOutputConnectionState?.();
};

export const ControlSocketProvider = ({ children, role = 'control' }) => {
    const socketRef = useRef(null);
    const reconnectTimeoutRef = useRef(null);
    const heartbeatIntervalRef = useRef(null);
    const currentStateTimeoutRef = useRef(null);
    const clientId = useRef(`control_${Date.now()}`);
    const readyRef = useRef(false);
    const hasCompletedInitialControlSyncRef = useRef(false);
    const appliedSavedLiveSafetyRef = useRef(false);
    const startupTimingsRef = useRef({});

    const [connectionStatus, setConnectionStatus] = useState('disconnected');
    const [ready, setReady] = useState(false);
    const [lastSyncTime, setLastSyncTime] = useState(null);
    const [liveSafety, setLiveSafety] = useState({ enabled: false, updatedAt: null, updatedBy: null });
    const [actionLog, setActionLog] = useState([]);
    const [dockRuntime, setDockRuntime] = useState(null);
    const dockRuntimeRef = useRef(null);

    const {
        authStatus,
        setAuthStatus,
        ensureValidToken,
        refreshAuthToken,
        clearAuthToken,
    } = useAuth();

    const { registerAuthenticatedHandlers } = useSocketEvents(role);

    const getClientType = useCallback(() => {
        if (window.electronAPI) return 'desktop';
        const requestedClientType = getRequestedControllerClientType();
        if (requestedClientType) return requestedClientType;
        if (/Android|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)) {
            return 'mobile';
        }
        return 'web';
    }, []);

    const startHeartbeat = useCallback(() => {
        if (heartbeatIntervalRef.current) {
            clearInterval(heartbeatIntervalRef.current);
        }
        heartbeatIntervalRef.current = setInterval(() => {
            if (socketRef.current?.connected) {
                socketRef.current.emit('heartbeat');
            }
        }, 30000);
    }, []);

    const stopHeartbeat = useCallback(() => {
        if (heartbeatIntervalRef.current) {
            clearInterval(heartbeatIntervalRef.current);
            heartbeatIntervalRef.current = null;
        }
    }, []);

    const emitBackoffWarning = useCallback((detail) => {
        window.dispatchEvent(new CustomEvent('connection-backoff-warning', { detail }));
    }, []);

    const clearBackoffWarning = useCallback(() => {
        window.dispatchEvent(new CustomEvent('connection-backoff-clear'));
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

    const clearCurrentStateTimeout = useCallback(() => {
        if (currentStateTimeoutRef.current) {
            clearTimeout(currentStateTimeoutRef.current);
            currentStateTimeoutRef.current = null;
        }
    }, []);

    const cleanupSocket = useCallback(() => {
        return new Promise((resolve) => {
            clearCurrentStateTimeout();
            clearCachedOutputPresence();
            if (!socketRef.current) {
                resolve();
                return;
            }
            const socket = socketRef.current;
            socketRef.current = null;
            readyRef.current = false;
            setReady(false);

            const cleanupTimeout = setTimeout(() => {
                logWarn(`Socket cleanup timeout for ${clientId.current}`);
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
    }, [clearCurrentStateTimeout]);

    const disposeCurrentSocket = useCallback((socket, reason) => {
        if (!socket || socketRef.current !== socket) {
            return false;
        }

        clearCurrentStateTimeout();
        socketRef.current = null;
        readyRef.current = false;
        setReady(false);
        stopHeartbeat();
        clearCachedOutputPresence();

        try {
            socket.removeAllListeners();
            socket.disconnect();
        } catch (error) {
            logError(`Socket dispose error (${reason}):`, error);
        }

        return true;
    }, [clearCurrentStateTimeout, stopHeartbeat]);

    const connectSocketInternal = useCallback(async () => {
        const canConnect = connectionManager.canAttemptConnection(clientId.current);

        if (!canConnect.allowed) {
            if (canConnect.reason === 'already_connecting') {
                return;
            }

            const state = connectionManager.getConnectionState(clientId.current);
            const retryDelay = canConnect.remainingMs || Math.max(0, state.backoffUntil ? state.backoffUntil - Date.now() : 1000);

            if (retryDelay >= LONG_BACKOFF_WARNING_MS) {
                emitBackoffWarning({
                    scope: canConnect.reason === 'global_backoff' ? 'global' : 'client',
                    remainingMs: retryDelay,
                    reason: canConnect.reason,
                    clientId: clientId.current,
                    attempts: state.attemptCount,
                    timestamp: Date.now(),
                });
            } else {
                clearBackoffWarning();
            }

            if (reconnectTimeoutRef.current) {
                clearTimeout(reconnectTimeoutRef.current);
            }
            reconnectTimeoutRef.current = setTimeout(() => {
                connectSocketInternal();
            }, retryDelay);
            return;
        }

        clearBackoffWarning();

        // StrictMode cleanup, forceReconnect, or a retry can supersede this attempt while it awaits.
        // A stale attempt must not open a socket: it would finish the initial sync, then be torn
        // down or orphaned by the current attempt, rejecting operator commands in between.
        const attempt = connectionManager.startConnectionAttempt(clientId.current);
        const isStaleAttempt = () => !connectionManager.isCurrentAttempt(clientId.current, attempt);

        try {
            const attemptStartedAt = getStartupClock();
            startupTimingsRef.current = { attemptStartedAt };
            setAuthStatus('authenticating');
            setConnectionStatus('connecting');

            const clientType = getClientType();
            const token = await ensureValidToken(clientType);
            if (isStaleAttempt()) return;
            const tokenResolvedAt = getStartupClock();
            startupTimingsRef.current.tokenMs = tokenResolvedAt - attemptStartedAt;

            if (!token) {
                throw new Error('Authentication token was not provided');
            }

            const socketUrl = resolveBackendOrigin();
            await cleanupSocket();
            if (isStaleAttempt()) return;
            const socketStartedAt = getStartupClock();
            startupTimingsRef.current.socketStartedAt = socketStartedAt;

            socketRef.current = io(socketUrl, {
                transports: ['websocket', 'polling'],
                timeout: 10000,
                reconnection: false,
                forceNew: true,
                auth: { token, purpose: role },
            });

            if (socketRef.current) {
                const socket = socketRef.current;
                const isDesktopApp = clientType === 'desktop';
                socket.onAny(recordSocketEvent);

                const handleConnect = () => {
                    const socketConnectedAt = getStartupClock();
                    startupTimingsRef.current.socketConnectedAt = socketConnectedAt;
                    startupTimingsRef.current.socketMs = socketConnectedAt - socketStartedAt;
                    logDebug(`Control socket connected: ${clientId.current}`);
                    connectionManager.recordConnectionSuccess(clientId.current);
                    setConnectionStatus('connected');
                    setAuthStatus('authenticated');
                    const syncTime = Date.now();
                    setLastSyncTime(syncTime);
                    try {
                        writePersistentStorageItem('lastSyncTime', syncTime.toString());
                    } catch (err) {
                        console.warn('Failed to store lastSyncTime:', err);
                    }
                    startHeartbeat();

                    clearCurrentStateTimeout();
                    currentStateTimeoutRef.current = setTimeout(() => {
                        if (socketRef.current !== socket || readyRef.current) return;
                        const error = new Error(`currentState not received within ${CURRENT_STATE_READY_TIMEOUT_MS}ms`);
                        logWarn(`Control socket ready timeout for ${clientId.current}; reconnecting`, {
                            role,
                            socketId: socket.id,
                            connected: socket.connected,
                        });
                        connectionManager.recordConnectionFailure(clientId.current, error);
                        setConnectionStatus('error');
                        readyRef.current = false;
                        setReady(false);
                        disposeCurrentSocket(socket, 'currentState-timeout');
                        scheduleRetry();
                    }, CURRENT_STATE_READY_TIMEOUT_MS);

                    socket.once('currentState', () => {
                        const readyAt = getStartupClock();
                        startupTimingsRef.current.readyAt = readyAt;
                        startupTimingsRef.current.stateSyncMs = readyAt - socketConnectedAt;
                        startupTimingsRef.current.totalConnectionMs = readyAt - attemptStartedAt;
                        clearCurrentStateTimeout();
                        hasCompletedInitialControlSyncRef.current = true;
                        readyRef.current = true;
                        setReady(true);
                        window.dispatchEvent(new CustomEvent('sync-completed'));
                        logDebug('Control socket ready after receiving currentState');
                    });
                };

                const handleConnectError = (error) => {
                    clearCurrentStateTimeout();
                    logError(`Control socket connection error:`, error);
                    connectionManager.recordConnectionFailure(clientId.current, error);
                    if (error?.message?.includes('Authentication') || error?.message?.includes('token')) {
                        handleAuthError(error.message, false);
                    }
                    setConnectionStatus('error');
                    readyRef.current = false;
                    setReady(false);
                    disposeCurrentSocket(socket, 'connect_error');
                    scheduleRetry();
                };

                const handleDisconnect = (reason) => {
                    clearCurrentStateTimeout();
                    logDebug(`Control socket disconnected: ${reason}`);
                    setConnectionStatus('disconnected');
                    readyRef.current = false;
                    setReady(false);
                    stopHeartbeat();

                    if (reason !== 'io client disconnect') {
                        disposeCurrentSocket(socket, `disconnect:${reason}`);
                        scheduleRetry();
                    }
                };

                socket.on('connect', handleConnect);
                socket.on('connect_error', handleConnectError);
                socket.on('disconnect', handleDisconnect);

                socket.on('currentState', (state) => {
                    clearCurrentStateTimeout();
                    hasCompletedInitialControlSyncRef.current = true;
                    const syncTime = Date.now();
                    setLastSyncTime(syncTime);
                    if (state?.liveSafety && typeof state.liveSafety.enabled === 'boolean') {
                        setLiveSafety(state.liveSafety);
                    }
                    try {
                        writePersistentStorageItem('lastSyncTime', syncTime.toString());
                    } catch (err) {
                        console.warn('Failed to store lastSyncTime:', err);
                    }
                });

                socket.on('periodicStateSync', (state) => {
                    const syncTime = Date.now();
                    setLastSyncTime(syncTime);
                    if (state?.liveSafety && typeof state.liveSafety.enabled === 'boolean') {
                        setLiveSafety(state.liveSafety);
                    }
                });

                socket.on('liveSafetyUpdate', (nextLiveSafety) => {
                    if (nextLiveSafety && typeof nextLiveSafety.enabled === 'boolean') {
                        setLiveSafety(nextLiveSafety);
                    }
                });

                socket.on('liveSafetyBlocked', (payload) => {
                    window.dispatchEvent(new CustomEvent('live-safety-blocked', {
                        detail: payload,
                    }));
                });

                socket.on('actionLogSnapshot', (entries) => {
                    if (Array.isArray(entries)) {
                        setActionLog(entries);
                    }
                });

                socket.on('actionLogUpdate', (entry) => {
                    if (entry && typeof entry === 'object') {
                        setActionLog((prev) => [...prev, entry].slice(-750));
                    }
                });

                registerAuthenticatedHandlers({
                    socket,
                    clientType,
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
            logError(`Control socket connection failed:`, error);
            connectionManager.recordConnectionFailure(clientId.current, error);
            setAuthStatus('failed');
            setConnectionStatus('error');
            readyRef.current = false;
            setReady(false);
            scheduleRetry();
        }
    }, [
        getClientType,
        ensureValidToken,
        cleanupSocket,
        registerAuthenticatedHandlers,
        startHeartbeat,
        stopHeartbeat,
        handleAuthError,
        disposeCurrentSocket,
        setAuthStatus,
        setConnectionStatus,
        emitBackoffWarning,
        clearBackoffWarning,
        clearCurrentStateTimeout,
        role
    ]);

    const scheduleRetry = useCallback(() => {
        if (reconnectTimeoutRef.current) {
            clearTimeout(reconnectTimeoutRef.current);
        }

        const canConnect = connectionManager.canAttemptConnection(clientId.current);
        const state = connectionManager.getConnectionState(clientId.current);
        const retryDelay = canConnect.remainingMs || Math.max(0, state.backoffUntil ? state.backoffUntil - Date.now() : 1000);

        reconnectTimeoutRef.current = setTimeout(() => {
            connectSocketInternal();
        }, retryDelay);
    }, [connectSocketInternal]);

    const createEmitFunction = useCallback((eventName, {
        intent = CONTROL_COMMAND_INTENTS.operator,
    } = {}) => {
        return (...args) => {
            if (!socketRef.current?.connected || !readyRef.current || authStatus !== 'authenticated') {
                if (shouldNotifyRejectedControlCommand({
                    hasCompletedInitialSync: hasCompletedInitialControlSyncRef.current,
                    intent,
                })) {
                    window.dispatchEvent(new CustomEvent('command-rejected', {
                        detail: {
                            eventName,
                            message: 'The action was not sent because live control is disconnected. Reconnect and try again.',
                        },
                    }));
                } else {
                    logDebug(`Suppressed ${eventName} rejection without operator feedback`, {
                        intent,
                        hasCompletedInitialSync: hasCompletedInitialControlSyncRef.current,
                    });
                }
                return false;
            }

            socketRef.current.emit(eventName, ...args);
            logDebug(`Emitted ${eventName}:`, ...args);
            return true;
        };
    }, [authStatus]);

    const replaceSetlist = useCallback((files) => new Promise((resolve) => {
        const socket = socketRef.current;
        if (!socket?.connected || !readyRef.current || authStatus !== 'authenticated') {
            resolve({ success: false, error: 'Setlist service is not connected' });
            return;
        }

        let settled = false;
        const finish = (result) => {
            if (settled) return;
            settled = true;
            clearTimeout(timeoutId);
            resolve(result?.success
                ? result
                : { success: false, error: result?.error || 'Setlist replacement failed' });
        };
        const timeoutId = setTimeout(() => {
            finish({ success: false, error: 'Setlist replacement timed out' });
        }, 10000);

        socket.emit('setlistReplace', { files }, finish);
        logDebug(`Emitted setlistReplace for ${Array.isArray(files) ? files.length : 0} files`);
    }), [authStatus]);

    const updateSetlistItem = useCallback((fileId, file) => new Promise((resolve) => {
        const socket = socketRef.current;
        if (!socket?.connected || !readyRef.current || authStatus !== 'authenticated') {
            resolve({ success: false, error: 'Setlist service is not connected' });
            return;
        }

        let settled = false;
        const finish = (result) => {
            if (settled) return;
            settled = true;
            clearTimeout(timeoutId);
            resolve(result?.success
                ? result
                : { success: false, error: result?.error || 'Setlist item update failed' });
        };
        const timeoutId = setTimeout(() => {
            finish({ success: false, error: 'Setlist item update timed out' });
        }, 10000);

        socket.emit('setlistItemUpdate', { fileId, file }, finish);
        logDebug(`Emitted setlistItemUpdate for ${fileId}`);
    }), [authStatus]);

    const saveDockSong = useCallback((song) => new Promise((resolve) => {
        const socket = socketRef.current;
        if (!socket?.connected || !readyRef.current || authStatus !== 'authenticated') {
            resolve({ success: false, error: 'LyricDisplay is not connected' });
            return;
        }
        socket.timeout(DOCK_SONG_SAVE_TIMEOUT_MS).emit('dockSongSave', song, (error, result) => {
            resolve(error
                ? { success: false, error: 'LyricDisplay did not confirm the save' }
                : result || { success: false });
        });
    }), [authStatus]);

    const emitLineUpdate = useCallback((value) => {
        const payload = (value && typeof value === 'object' && !Array.isArray(value))
            ? ('index' in value ? value : { index: value })
            : { index: value };
        return createEmitFunction('lineUpdate')(payload);
    }, [createEmitFunction]);

    const emitLyricsLoad = useCallback(createEmitFunction('lyricsLoad'), [createEmitFunction]);

    const emitStyleUpdate = useCallback((outputOrPayload, maybeSettings) => {
        const payload = (outputOrPayload && typeof outputOrPayload === 'object' && !Array.isArray(outputOrPayload) && 'output' in outputOrPayload && 'settings' in outputOrPayload)
            ? outputOrPayload
            : { output: outputOrPayload, settings: maybeSettings };
        return createEmitFunction('styleUpdate')(payload);
    }, [createEmitFunction]);

    const emitOutputToggle = useCallback(createEmitFunction('outputToggle'), [createEmitFunction]);
    const emitIndividualOutputToggle = useCallback(createEmitFunction('individualOutputToggle'), [createEmitFunction]);
    const emitSetlistAdd = useCallback(createEmitFunction('setlistAdd'), [createEmitFunction]);
    const emitSetlistRemove = useCallback(createEmitFunction('setlistRemove'), [createEmitFunction]);
    const emitSetlistLoad = useCallback(createEmitFunction('setlistLoad'), [createEmitFunction]);
    const emitRequestSetlist = useCallback(createEmitFunction('requestSetlist'), [createEmitFunction]);
    const emitSetlistClear = useCallback(createEmitFunction('setlistClear'), [createEmitFunction]);
    const emitSetlistReorder = useCallback(createEmitFunction('setlistReorder'), [createEmitFunction]);
    const emitLyricsDraftSubmit = useCallback(createEmitFunction('lyricsDraftSubmit'), [createEmitFunction]);
    const emitLyricsDraftApprove = useCallback(createEmitFunction('lyricsDraftApprove'), [createEmitFunction]);
    const emitLyricsDraftReject = useCallback(createEmitFunction('lyricsDraftReject'), [createEmitFunction]);
    const emitStageTimerUpdate = useCallback(createEmitFunction('stageTimerUpdate'), [createEmitFunction]);
    const emitStageMessagesUpdate = useCallback(createEmitFunction('stageMessagesUpdate'), [createEmitFunction]);
    const emitSplitNormalGroup = useCallback(createEmitFunction('splitNormalGroup'), [createEmitFunction]);
    const emitAutoplayStateUpdate = useCallback(createEmitFunction('autoplayStateUpdate', {
        intent: CONTROL_COMMAND_INTENTS.background,
    }), [createEmitFunction]);
    const emitOutputRemove = useCallback(createEmitFunction('outputRemove'), [createEmitFunction]);
    const emitOutputsRegister = useCallback(createEmitFunction('outputsRegister'), [createEmitFunction]);
    const emitLiveSafetySet = useCallback((enabled, {
        intent = CONTROL_COMMAND_INTENTS.operator,
    } = {}) => {
        return createEmitFunction('liveSafetySet', { intent })({ enabled: Boolean(enabled) });
    }, [createEmitFunction]);
    const emitRequestActionLog = useCallback((payload = {}) => {
        return createEmitFunction('requestActionLog', {
            intent: CONTROL_COMMAND_INTENTS.background,
        })(payload);
    }, [createEmitFunction]);
    const emitActionLogClear = useCallback(() => {
        return createEmitFunction('actionLogClear')();
    }, [createEmitFunction]);

    useEffect(() => {
        if (typeof window === 'undefined') return;

        const snapshot = {
            connectionStatus,
            authStatus,
            ready,
            lastSyncTime,
            liveSafety,
        };
        window.__lyricDisplayControlSocketState = snapshot;
        window.dispatchEvent(new CustomEvent('control-socket-state-updated', { detail: snapshot }));
    }, [authStatus, connectionStatus, lastSyncTime, liveSafety, ready]);

    useEffect(() => {
        if (typeof window === 'undefined') return;

        const snapshot = {
            actionLog,
            ready,
            authStatus,
            connectionStatus,
        };
        window.__lyricDisplayActionLogState = snapshot;
        window.dispatchEvent(new CustomEvent('action-log-state-updated', { detail: snapshot }));
    }, [actionLog, authStatus, connectionStatus, ready]);

    useEffect(() => {
        if (typeof window === 'undefined') return undefined;

        const handleSetLiveSafety = (event) => {
            const enabled = event?.detail?.enabled;
            if (typeof enabled === 'boolean') {
                emitLiveSafetySet(enabled);
            }
        };

        window.addEventListener('live-safety-set-requested', handleSetLiveSafety);
        return () => window.removeEventListener('live-safety-set-requested', handleSetLiveSafety);
    }, [emitLiveSafetySet]);

    useEffect(() => {
        if (typeof window === 'undefined') return undefined;

        const handleRequestActionLog = (event) => {
            emitRequestActionLog(event?.detail || {});
        };
        const handleClearActionLog = () => {
            emitActionLogClear();
        };

        window.addEventListener('action-log-requested', handleRequestActionLog);
        window.addEventListener('action-log-clear-requested', handleClearActionLog);
        return () => {
            window.removeEventListener('action-log-requested', handleRequestActionLog);
            window.removeEventListener('action-log-clear-requested', handleClearActionLog);
        };
    }, [emitActionLogClear, emitRequestActionLog]);

    useEffect(() => {
        if (!ready || authStatus !== 'authenticated' || !window.electronAPI?.preferences?.get) return;
        if (appliedSavedLiveSafetyRef.current) return;
        appliedSavedLiveSafetyRef.current = true;

        let cancelled = false;
        window.electronAPI.preferences.get('general.liveSafetyMode')
            .then((result) => {
                if (cancelled || result?.success === false || typeof result?.value !== 'boolean') return;
                if (result.value !== Boolean(liveSafety?.enabled)) {
                    emitLiveSafetySet(result.value, {
                        intent: CONTROL_COMMAND_INTENTS.background,
                    });
                }
            })
            .catch((error) => {
                console.warn('[LiveSafety] Failed to load saved preference:', error);
            });

        return () => {
            cancelled = true;
        };
    }, [authStatus, emitLiveSafetySet, liveSafety?.enabled, ready]);

    const forceReconnect = useCallback(() => {
        logDebug('Force reconnecting control socket...');
        connectionManager.cleanup(clientId.current);

        if (reconnectTimeoutRef.current) {
            clearTimeout(reconnectTimeoutRef.current);
        }

        cleanupSocket().then(() => {
            setConnectionStatus('disconnected');
            setAuthStatus('pending');
            readyRef.current = false;
            setReady(false);
            clearBackoffWarning();

            setTimeout(() => {
                connectSocketInternal();
            }, 100);
        });
    }, [cleanupSocket, connectSocketInternal, clearBackoffWarning, setAuthStatus]);

    useEffect(() => {
        if (typeof window === 'undefined') return undefined;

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
    }, [connectionStatus, forceReconnect]);

    useEffect(() => {
        if (typeof window === 'undefined') return undefined;
        if (getClientType() !== 'obsDock') return undefined;
        if (connectionStatus === 'connecting') return undefined;

        let cancelled = false;
        let checking = false;
        const connected = connectionStatus === 'connected';

        const checkDockRuntime = async () => {
            if (cancelled || checking) return;
            checking = true;
            const runtime = await readDockRuntime(resolveBackendOrigin());
            checking = false;
            if (cancelled) return;

            const previous = dockRuntimeRef.current;
            dockRuntimeRef.current = runtime;
            setDockRuntime(runtime);
            if (connected || !shouldReconnectDock(previous, runtime)) return;

            logDebug('LyricDisplay is available to the dock again; reconnecting now');
            forceReconnect();
        };

        checkDockRuntime();
        const interval = connected ? null : window.setInterval(checkDockRuntime, OBS_DOCK_RECOVERY_POLL_MS);

        return () => {
            cancelled = true;
            if (interval) window.clearInterval(interval);
        };
    }, [connectionStatus, forceReconnect, getClientType]);

    // Connection diagnostics
    const getConnectionDiagnostics = useCallback(() => {
        return {
            connectionStatus,
            authStatus,
            ready: readyRef.current,
            lastSyncTime,
            stats: connectionManager.getStats(),
            clientId: clientId.current,
        };
    }, [connectionStatus, authStatus, lastSyncTime]);

    const getStartupTimings = useCallback(() => {
        const timings = startupTimingsRef.current;
        return {
            tokenMs: timings.tokenMs ?? null,
            socketMs: timings.socketMs ?? null,
            stateSyncMs: timings.stateSyncMs ?? null,
            totalConnectionMs: timings.totalConnectionMs ?? null,
        };
    }, []);

    useEffect(() => {
        const handleSyncCompleted = () => {
            const syncTime = Date.now();
            setLastSyncTime(syncTime);
            try {
                writePersistentStorageItem('lastSyncTime', syncTime.toString());
            } catch (err) {
                console.warn('Failed to store lastSyncTime:', err);
            }
        };

        window.addEventListener('sync-completed', handleSyncCompleted);
        return () => window.removeEventListener('sync-completed', handleSyncCompleted);
    }, []);

    useEffect(() => {
        connectSocketInternal();

        return () => {
            // React StrictMode replays this effect in development. Wait for the
            // replayed socket's own initial sync before showing rejection feedback.
            hasCompletedInitialControlSyncRef.current = false;
            clearBackoffWarning();
            clearCurrentStateTimeout();
            if (reconnectTimeoutRef.current) {
                clearTimeout(reconnectTimeoutRef.current);
            }
            stopHeartbeat();
            connectionManager.cleanup(clientId.current);
            cleanupSocket();
        };
    }, [connectSocketInternal, stopHeartbeat, cleanupSocket, clearBackoffWarning, clearCurrentStateTimeout]);

    useEffect(() => {
        const handleDiagnosticsRequest = () => {
            const diagnostics = getConnectionDiagnostics();
            window.dispatchEvent(new CustomEvent('connection-diagnostics', { detail: diagnostics }));
        };

        window.addEventListener('request-connection-diagnostics', handleDiagnosticsRequest);
        return () => window.removeEventListener('request-connection-diagnostics', handleDiagnosticsRequest);
    }, [getConnectionDiagnostics]);

    // The provider wraps the whole control panel, so a fresh value object re-rendered every
    // consumer on each action-log entry and sync tick. The action log reaches its modal through
    // the window bridge above and is deliberately not part of this value.
    const socket = socketRef.current;
    const value = useMemo(() => ({
        dockRuntime,
        saveDockSong,
        socket,
        emitLineUpdate,
        emitLyricsLoad,
        emitStyleUpdate,
        emitOutputToggle,
        emitIndividualOutputToggle,
        emitSetlistAdd,
        emitSetlistRemove,
        emitSetlistLoad,
        emitRequestSetlist,
        emitSetlistClear,
        emitSetlistReorder,
        replaceSetlist,
        updateSetlistItem,
        emitLyricsDraftSubmit,
        emitLyricsDraftApprove,
        emitLyricsDraftReject,
        emitStageTimerUpdate,
        emitStageMessagesUpdate,
        emitSplitNormalGroup,
        emitAutoplayStateUpdate,
        emitOutputRemove,
        emitOutputsRegister,
        emitLiveSafetySet,
        emitRequestActionLog,
        emitActionLogClear,
        connectionStatus,
        authStatus,
        forceReconnect,
        refreshAuthToken,
        isConnected: connectionStatus === 'connected',
        isAuthenticated: authStatus === 'authenticated',
        ready,
        lastSyncTime,
        liveSafety,
        getConnectionDiagnostics,
        getStartupTimings,
    }), [
        dockRuntime,
        saveDockSong,
        socket,
        emitLineUpdate,
        emitLyricsLoad,
        emitStyleUpdate,
        emitOutputToggle,
        emitIndividualOutputToggle,
        emitSetlistAdd,
        emitSetlistRemove,
        emitSetlistLoad,
        emitRequestSetlist,
        emitSetlistClear,
        emitSetlistReorder,
        replaceSetlist,
        updateSetlistItem,
        emitLyricsDraftSubmit,
        emitLyricsDraftApprove,
        emitLyricsDraftReject,
        emitStageTimerUpdate,
        emitStageMessagesUpdate,
        emitSplitNormalGroup,
        emitAutoplayStateUpdate,
        emitOutputRemove,
        emitOutputsRegister,
        emitLiveSafetySet,
        emitRequestActionLog,
        emitActionLogClear,
        connectionStatus,
        authStatus,
        forceReconnect,
        refreshAuthToken,
        ready,
        lastSyncTime,
        liveSafety,
        getConnectionDiagnostics,
        getStartupTimings,
    ]);

    return (
        <ControlSocketContext.Provider value={value}>
            {children}
        </ControlSocketContext.Provider>
    );
};
