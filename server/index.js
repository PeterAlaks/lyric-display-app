import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import { MAX_SETLIST_SOCKET_PAYLOAD_BYTES } from '../shared/setlistLimits.js';
import dotenv from 'dotenv';
import rateLimit from 'express-rate-limit';
import registerSocketEvents, { getOutputRegistry, hasOutput } from './events.js';
import SimpleSecretManager from './security/secretManager.js';
import { createTokenService } from './auth/tokens.js';
import { createRequestAuthenticator } from './auth/httpAuth.js';
import { createSocketAuthenticator } from './auth/socketAuth.js';
import { hasPermission } from './auth/permissions.js';
import { corsMiddleware } from './middleware/cors.js';
import { localhostOnly } from './middleware/localhostOnly.js';
import { createMediaPaths } from './media/paths.js';
import { createUserMediaService } from './media/userMedia.js';
import { createBackgroundMediaService } from './media/backgroundMedia.js';
import { createUploadMiddleware } from './media/uploads.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerOutputRoutes } from './routes/outputs.js';
import { registerConnectionRoutes } from './routes/connection.js';
import { registerMediaRoutes } from './routes/media.js';
import { registerAdminSecretRoutes } from './routes/adminSecrets.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerIntegrationRoutes } from './routes/integrations.js';
import { registerAppControlRoutes } from './routes/appControl.js';
import { registerTemplateRoutes } from './routes/templates.js';
import { flushPersistedSessionState, loadPersistedSessionState } from './realtime/sessionPersistence.js';
import { scheduleStageTimerBoundary } from './realtime/timerScheduler.js';
import { setLyricsParsingConfig } from './realtime/lyricsParsingConfig.js';
import { emitControllerEvent, setCcliLicenseNumber } from './realtime/broadcast.js';
import { notifyOutputPresenceChange } from './realtime/state.js';
import { REALTIME_EVENTS } from '../shared/apiContractRegistry.js';
import { DEFAULT_BACKEND_PORT, normalizeBackendPort } from '../shared/backendPort.js';
import { DEFAULT_LANGUAGE, LANGUAGE_ENV, localizeIndexHtml, normalizeLanguage } from '../shared/i18n.js';
import { isStorageCapacityError, toStorageWriteFailure } from '../shared/storageErrors.js';

dotenv.config();

const reportFatalStorageFailure = (error) => {
  if (!isStorageCapacityError(error) || typeof process.send !== 'function') return;
  try {
    process.send({
      type: 'storage-write-failed',
      operation: 'backend',
      ...toStorageWriteFailure(error, { subject: 'application data' }),
    });
  } catch {
  }
};

process.on('uncaughtException', (error) => {
  console.error('Backend uncaught exception:', error);
  reportFatalStorageFailure(error);
  process.exit(1);
});

process.on('unhandledRejection', (reason) => {
  console.error('Backend unhandled rejection:', reason);
  reportFatalStorageFailure(reason);
  process.exit(1);
});

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const secretManager = new SimpleSecretManager();
const startupSecretRotation = await secretManager.rotateJWTSecretIfStale();
const secrets = startupSecretRotation.secrets;

if (typeof process.send === 'function') {
  try {
    process.send({ type: 'security-admin-key', adminKey: secrets.ADMIN_ACCESS_KEY });
  } catch (error) {
    console.warn('Failed to hand admin credentials to the Electron parent process:', error.message);
  }
}

if (startupSecretRotation.rotated) {
  console.log('JWT secret auto-rotated during startup because it was stale');
}

const JWT_SECRET = secrets.JWT_SECRET;
const TOKEN_EXPIRY = secrets.TOKEN_EXPIRY || process.env.TOKEN_EXPIRY || '24h';
const ADMIN_TOKEN_EXPIRY = secrets.ADMIN_TOKEN_EXPIRY || process.env.ADMIN_TOKEN_EXPIRY || '7d';

global.controllerJoinCode = String(Math.floor(100000 + Math.random() * 900000));

const app = express();
const server = http.createServer(app);
const PORT = normalizeBackendPort(process.env.PORT, DEFAULT_BACKEND_PORT);
const isDev = process.env.NODE_ENV === 'development';

const tokenService = createTokenService({
  secrets,
  jwtSecret: JWT_SECRET,
  tokenExpiry: TOKEN_EXPIRY,
  adminTokenExpiry: ADMIN_TOKEN_EXPIRY,
});

const authenticateRequest = createRequestAuthenticator({
  verifyToken: tokenService.verifyToken,
});

const tokenRateLimit = rateLimit({
  windowMs: secrets.RATE_LIMIT_WINDOW_MS || 15 * 60 * 1000,
  max: secrets.RATE_LIMIT_MAX_REQUESTS || 50,
  message: { error: 'Too many token requests, try again later' },
  standardHeaders: true,
  legacyHeaders: false,
});

const dataRoot = process.env.LYRICDISPLAY_DATA_DIR
  ? path.resolve(process.env.LYRICDISPLAY_DATA_DIR)
  : path.join(__dirname, '..');

const mediaPaths = createMediaPaths({ dataRoot });
const userMediaService = createUserMediaService(mediaPaths);
const backgroundMediaService = createBackgroundMediaService(mediaPaths);
const uploadMiddleware = createUploadMiddleware({
  ...mediaPaths,
  getMediaDirectory: userMediaService.getMediaDirectory,
});

await loadPersistedSessionState({ dataRoot });

app.use(corsMiddleware);
app.use(express.json());
app.use('/api/auth', tokenRateLimit);

registerOutputRoutes(app, { getOutputRegistry, hasOutput });
registerIntegrationRoutes(app, { getOutputRegistry, port: PORT });
registerAppControlRoutes(app, { localhostOnly });
registerTemplateRoutes(app, { localhostOnly });
registerAuthRoutes(app, { secrets, tokenService, localhostOnly, hasOutput });
registerConnectionRoutes(app, { authenticateRequest });
registerMediaRoutes(app, {
  authenticateRequest,
  backgroundMediaService,
  userMediaService,
  ...uploadMiddleware,
  uploadsRoot: mediaPaths.uploadsRoot,
});
registerAdminSecretRoutes(app, { localhostOnly, secretManager });

const io = new Server(server, {
  maxHttpBufferSize: MAX_SETLIST_SOCKET_PAYLOAD_BYTES,
  cors: {
    origin: '*',
  }
});

io.use(createSocketAuthenticator({
  verifyToken: tokenService.verifyToken,
  hasOutput,
}));

registerSocketEvents(io, { hasPermission });
scheduleStageTimerBoundary(io);

registerHealthRoutes(app, {
  io,
  port: PORT,
  authenticateRequest,
  secretManager,
  startupSecretRotation,
  tokenRateLimit,
});

process.on('message', (message) => {
  if (message?.type === 'obs-dock-local-auth') {
    process.env.LYRICDISPLAY_OBS_DOCK_LOCAL_AUTH = message.enabled ? '1' : '';
    return;
  }

  if (message?.type === 'song-credits-config') {
    setCcliLicenseNumber(io, message.config?.ccliLicenseNumber);
    return;
  }

  if (message?.type === 'lyrics-parsing-config') {
    const parsingOptions = setLyricsParsingConfig(message.config);
    emitControllerEvent(
      io,
      REALTIME_EVENTS.lyricsParsingOptionsUpdate,
      parsingOptions
    );
  }
});

// The IPC channel closes when Electron exits, however it exits. Outside Windows nothing else ends
// this process, and a leftover backend would keep the port from the next launch.
process.once('disconnect', () => {
  console.log('Electron has exited; stopping the backend');
  const exitTimer = setTimeout(() => process.exit(0), 1500);
  flushPersistedSessionState()
    .catch((error) => console.warn('Failed to save the session before exit:', error))
    .finally(() => {
      clearTimeout(exitTimer);
      process.exit(0);
    });
});

if (!isDev) {
  const frontendPath = path.join(__dirname, '..', 'dist');
  const language = normalizeLanguage(process.env[LANGUAGE_ENV]);
  const localizedIndex = language === DEFAULT_LANGUAGE
    ? null
    : localizeIndexHtml(fs.readFileSync(path.join(frontendPath, 'index.html'), 'utf8'), language);
  const sendInterface = (res) => {
    if (localizedIndex) return res.type('html').send(localizedIndex);
    return res.sendFile('index.html', { root: frontendPath });
  };

  if (localizedIndex) app.get(['/', '/index.html'], (req, res) => sendInterface(res));
  app.use(express.static(frontendPath));

  app.get('/{*splat}', (req, res) => {
    if (req.path.startsWith('/api/')) {
      return res.status(404).json({ error: 'API endpoint not found' });
    }
    const customOutputMatch = req.path.match(/^\/(output[3-6])\/?$/);
    if (customOutputMatch && !hasOutput(customOutputMatch[1])) {
      res.set('Cache-Control', 'no-store');
      return sendInterface(res.status(404));
    }
    return sendInterface(res);
  });
}

app.use((err, req, res, next) => {
  console.error('Express error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

server.listen(PORT, async () => {
  const secretsStatus = await secretManager.getSecretsStatus();

  console.log(`Server running at http://localhost:${PORT}`);
  console.log('Authentication enabled with JWT');
  console.log('Rate limiting active for auth endpoints');
  if (secretsStatus?.configPath) {
    console.log(`Secrets loaded from: ${secretsStatus.configPath}`);
  }

  if (secretsStatus?.needsRotation) {
    console.log(`JWT secret is ${secretsStatus.daysSinceRotation} days old - consider rotation`);
  }

  if (startupSecretRotation.rotated) {
    console.log('JWT secret startup rotation completed; previous tokens remain valid during the grace period');
  }

  console.log('Server fully initialized and listening on port', PORT);

  if (process.send) {
    notifyOutputPresenceChange({ force: true });
    process.send({
      status: 'ready',
      port: PORT,
      timestamp: new Date().toISOString(),
      pid: process.pid
    });
  }
}).on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use. Another instance may be running.`);
    if (process.send) {
      process.send({
        status: 'error',
        error: 'EADDRINUSE',
        port: PORT,
        message: `Port ${PORT} is already in use`
      });
    }
    process.exit(1);
  } else {
    console.error('Server error:', error);
    if (process.send) {
      process.send({
        status: 'error',
        error: error.code || 'UNKNOWN',
        message: error.message
      });
    }
    process.exit(1);
  }
});
