import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { assertJoinCodeAllowed, recordJoinCodeAttempt } from '../server/auth/joinCodeGuard.js';
import { getClientPermissions, hasPermission } from '../server/auth/permissions.js';
import { createTokenService } from '../server/auth/tokens.js';
import { createSocketAuthenticator } from '../server/auth/socketAuth.js';
import { corsMiddleware } from '../server/middleware/cors.js';
import { localhostOnly } from '../server/middleware/localhostOnly.js';
import { registerAdminSecretRoutes } from '../server/routes/adminSecrets.js';
import { registerAppControlRoutes } from '../server/routes/appControl.js';
import { registerAuthRoutes } from '../server/routes/auth.js';
import { registerTemplateRoutes } from '../server/routes/templates.js';

function createResponse() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

function createObsDockTokenRoute({ tokenService }) {
  const routes = [];
  const app = {
    post(path, ...handlers) {
      routes.push({ method: 'POST', path, handlers });
    },
    get() {},
  };

  registerAuthRoutes(app, { secrets: {}, tokenService, localhostOnly });

  const route = routes.find((candidate) => candidate.path === '/api/auth/obs-dock/token');
  assert.ok(route, 'OBS dock token route should be registered');
  return route.handlers;
}

function createAuthTokenRoute({ tokenService, hasOutput = () => true }) {
  const routes = [];
  const app = {
    post(path, ...handlers) {
      routes.push({ method: 'POST', path, handlers });
    },
    get() {},
  };

  registerAuthRoutes(app, { secrets: {}, tokenService, localhostOnly, hasOutput });

  const route = routes.find((candidate) => candidate.path === '/api/auth/token');
  assert.ok(route, 'Output token route should be registered');
  return route.handlers;
}

function createAppControlRoute(routePath, options = {}) {
  const routes = [];
  const app = {
    get(path, ...handlers) {
      routes.push({ method: 'GET', path, handlers });
    },
    post(path, ...handlers) {
      routes.push({ method: 'POST', path, handlers });
    },
  };

  registerAppControlRoutes(app, { localhostOnly, ...options });

  const route = routes.find((candidate) => candidate.path === routePath);
  assert.ok(route, `${routePath} route should be registered`);
  return route.handlers;
}

function createSwitchToDockModeRoute() {
  return createAppControlRoute('/api/app/switch-to-dock-mode');
}

function createSwitchToDesktopModeRoute() {
  return createAppControlRoute('/api/app/switch-to-desktop-mode');
}

function createTemplateRoute(routePath = '/api/templates/:type') {
  const routes = [];
  const app = {
    get(path, ...handlers) {
      routes.push({ method: 'GET', path, handlers });
    },
  };

  registerTemplateRoutes(app, { localhostOnly });

  const route = routes.find((candidate) => candidate.path === routePath);
  assert.ok(route, `${routePath} route should be registered`);
  return route.handlers;
}

async function invokeRoute(handlers, req) {
  const res = createResponse();
  let index = 0;

  const next = () => {
    index += 1;
    const handler = handlers[index];
    if (handler) {
      return handler(req, res, next);
    }
    return undefined;
  };

  await handlers[0](req, res, next);
  return res;
}

function createLocalRequest({ body = {}, origin = null, host = undefined } = {}) {
  return {
    body,
    params: {},
    ip: '127.0.0.1',
    socket: { remoteAddress: '127.0.0.1' },
    connection: { remoteAddress: '127.0.0.1' },
    get(name) {
      if (name.toLowerCase() === 'host') return host;
      return name.toLowerCase() === 'origin' ? origin : undefined;
    },
  };
}

function createTemplateRequest({ type = 'output', origin = null } = {}) {
  return {
    ...createLocalRequest({ origin }),
    params: { type },
  };
}

test('controller tokens are invalidated when the join code rotates', () => {
  const previousJoinCode = global.controllerJoinCode;
  global.controllerJoinCode = '123456';

  try {
    const tokenService = createTokenService({
      secrets: {},
      jwtSecret: 'test-current-secret',
      tokenExpiry: '1h',
      adminTokenExpiry: '1h',
    });

    const token = tokenService.generateToken({
      clientType: 'mobile',
      deviceId: 'device-a',
      sessionId: 'session-a',
      joinCode: '123456',
      permissions: getClientPermissions('mobile'),
    });

    assert.equal(tokenService.verifyToken(token)?.clientType, 'mobile');

    global.controllerJoinCode = '654321';
    assert.equal(tokenService.verifyToken(token), null);
  } finally {
    global.controllerJoinCode = previousJoinCode;
  }
});

test('token verification accepts previous signing secret during grace period', () => {
  const issuer = createTokenService({
    secrets: {},
    jwtSecret: 'test-previous-secret',
    tokenExpiry: '1h',
    adminTokenExpiry: '1h',
  });
  const verifier = createTokenService({
    secrets: {
      previousSecret: 'test-previous-secret',
      previousSecretExpiry: new Date(Date.now() + 60_000).toISOString(),
    },
    jwtSecret: 'test-current-secret',
    tokenExpiry: '1h',
    adminTokenExpiry: '1h',
  });

  const token = issuer.generateToken({
    clientType: 'desktop',
    deviceId: 'desktop-device',
    sessionId: 'desktop-session',
    permissions: getClientPermissions('desktop'),
  });

  assert.equal(verifier.verifyToken(token)?.clientType, 'desktop');
});

test('unregistered custom outputs are rejected before token issuance and socket connection', async () => {
  const tokenService = {
    generateToken() {
      return 'should-not-be-issued';
    },
    getExpiryForClient() {
      return '1h';
    },
  };
  const handlers = createAuthTokenRoute({
    tokenService,
    hasOutput: (outputId) => outputId !== 'output3',
  });
  const response = await invokeRoute(handlers, createLocalRequest({
    body: {
      clientType: 'output3',
      deviceId: 'output-device',
      sessionId: 'output-session',
    },
  }));

  assert.equal(response.statusCode, 404);
  assert.deepEqual(response.body, {
    error: 'Output route is not registered',
    code: 'OUTPUT_UNAVAILABLE',
    output: 'output3',
  });

  const authenticate = createSocketAuthenticator({
    verifyToken: () => ({
      clientType: 'output3',
      deviceId: 'output-device',
      sessionId: 'output-session',
      permissions: ['lyrics:read'],
    }),
    hasOutput: () => false,
  });
  const socket = {
    handshake: {
      query: {},
      auth: { token: 'cached-output-token', purpose: 'output3' },
    },
  };
  let authenticationError = null;
  authenticate(socket, (error) => {
    authenticationError = error;
  });

  assert.equal(authenticationError?.data?.code, 'OUTPUT_UNAVAILABLE');
  assert.equal(authenticationError?.data?.output, 'output3');
  assert.equal(socket.userData, undefined);
});

test('socket authentication retains only bounded client instance identifiers', () => {
  const authenticate = createSocketAuthenticator({
    verifyToken: () => ({
      clientType: 'output1',
      deviceId: 'output-device',
      sessionId: 'output-session',
      permissions: ['lyrics:read'],
    }),
  });
  const createSocket = (instanceId) => ({
    handshake: {
      query: {},
      auth: { token: 'output-token', purpose: 'output1', instanceId },
    },
  });

  const validSocket = createSocket('output1:3f0389df-a7a8-481a-9698-b79f693d73d6');
  let validError = null;
  authenticate(validSocket, (error) => {
    validError = error;
  });

  assert.equal(validError, undefined);
  assert.equal(validSocket.userData.clientInstanceId, 'output1:3f0389df-a7a8-481a-9698-b79f693d73d6');

  const invalidSocket = createSocket('invalid instance id with spaces');
  authenticate(invalidSocket, () => {});
  assert.equal(invalidSocket.userData.clientInstanceId, null);
});

test('join-code guard locks repeated failures and clears after success', () => {
  const context = {
    ip: '203.0.113.10',
    deviceId: `device-${Date.now()}-${Math.random()}`,
    sessionId: 'session-lockout',
  };

  assert.equal(assertJoinCodeAllowed(context).allowed, true);

  for (let i = 0; i < 5; i += 1) {
    recordJoinCodeAttempt({ ...context, success: false });
  }

  const locked = assertJoinCodeAllowed(context);
  assert.equal(locked.allowed, false);
  assert.equal(locked.remainingAttempts, 0);
  assert.ok(locked.retryAfterMs > 0);

  recordJoinCodeAttempt({ ...context, success: true });
  assert.equal(assertJoinCodeAllowed(context).allowed, true);
});

test('permission sets keep output clients read-only and desktop admin authoritative', () => {
  assert.deepEqual(getClientPermissions('output3'), ['lyrics:read', 'settings:read']);
  assert.equal(getClientPermissions('mobile').includes('setlist:write'), false);
  assert.equal(getClientPermissions('mobile').includes('lyrics:write'), true);
  assert.equal(getClientPermissions('obsDock').includes('admin:full'), false);
  assert.equal(getClientPermissions('obsDock').includes('setlist:write'), true);

  assert.equal(hasPermission({ userData: { permissions: ['admin:full'] } }, 'setlist:delete'), true);
  assert.equal(hasPermission({ userData: { permissions: ['lyrics:read'] } }, 'lyrics:write'), false);
});

test('OBS dock local headless auth mints limited obsDock tokens only for local dock pages', async () => {
  const previous = process.env.LYRICDISPLAY_OBS_DOCK_LOCAL_AUTH;
  process.env.LYRICDISPLAY_OBS_DOCK_LOCAL_AUTH = '1';

  try {
    const tokenService = createTokenService({
      secrets: {},
      jwtSecret: 'test-current-secret',
      tokenExpiry: '1h',
      adminTokenExpiry: '1h',
    });
    const handlers = createObsDockTokenRoute({ tokenService });

    const res = await invokeRoute(handlers, createLocalRequest({
      body: { deviceId: 'obs-device', sessionId: 'obs-session' },
      origin: 'http://localhost:5173',
    }));

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.clientType, 'obsDock');
    assert.equal(res.body.permissions.includes('admin:full'), false);
    assert.equal(tokenService.verifyToken(res.body.token)?.clientType, 'obsDock');
  } finally {
    if (previous === undefined) {
      delete process.env.LYRICDISPLAY_OBS_DOCK_LOCAL_AUTH;
    } else {
      process.env.LYRICDISPLAY_OBS_DOCK_LOCAL_AUTH = previous;
    }
  }
});

test('OBS dock auth rejects non-local origins even from loopback requests', async () => {
  const previous = process.env.LYRICDISPLAY_OBS_DOCK_LOCAL_AUTH;
  process.env.LYRICDISPLAY_OBS_DOCK_LOCAL_AUTH = '1';

  try {
    const tokenService = createTokenService({
      secrets: {},
      jwtSecret: 'test-current-secret',
      tokenExpiry: '1h',
      adminTokenExpiry: '1h',
    });
    const handlers = createObsDockTokenRoute({ tokenService });

    const res = await invokeRoute(handlers, createLocalRequest({
      body: { deviceId: 'obs-device' },
      origin: 'https://example.com',
    }));

    assert.equal(res.statusCode, 403);
    assert.match(res.body.error, /local dock page/i);
  } finally {
    if (previous === undefined) {
      delete process.env.LYRICDISPLAY_OBS_DOCK_LOCAL_AUTH;
    } else {
      process.env.LYRICDISPLAY_OBS_DOCK_LOCAL_AUTH = previous;
    }
  }
});

test('opaque origins cannot obtain a dock token or drive app control', async () => {
  // Any website can send "Origin: null" from a sandboxed iframe, so it never proves a local page.
  const previous = process.env.LYRICDISPLAY_OBS_DOCK_LOCAL_AUTH;
  const previousSend = process.send;
  const messages = [];
  process.env.LYRICDISPLAY_OBS_DOCK_LOCAL_AUTH = '1';
  process.send = (message) => messages.push(message);

  try {
    const tokenService = createTokenService({
      secrets: {},
      jwtSecret: 'test-current-secret',
      tokenExpiry: '1h',
      adminTokenExpiry: '1h',
    });
    const tokenResponse = await invokeRoute(createObsDockTokenRoute({ tokenService }), createLocalRequest({
      body: { deviceId: 'obs-device' },
      origin: 'null',
    }));
    assert.equal(tokenResponse.statusCode, 403);

    for (const routePath of ['/api/app/quit', '/api/app/switch-to-desktop-mode', '/api/app/switch-to-dock-mode']) {
      const res = await invokeRoute(
        createAppControlRoute(routePath, { appControlTimeoutMs: 10 }),
        createLocalRequest({ origin: 'null' }),
      );
      assert.equal(res.statusCode, 403, routePath);
    }
    assert.deepEqual(messages, []);
  } finally {
    if (previousSend === undefined) delete process.send;
    else process.send = previousSend;
    if (previous === undefined) delete process.env.LYRICDISPLAY_OBS_DOCK_LOCAL_AUTH;
    else process.env.LYRICDISPLAY_OBS_DOCK_LOCAL_AUTH = previous;
  }
});

test('local-only routes reject loopback connections addressed to another host name', async () => {
  // A tunnel or a rebound DNS name reaches the backend from 127.0.0.1 on behalf of someone remote.
  for (const [host, allowed] of [
    ['127.0.0.1:4000', true],
    ['localhost:4000', true],
    ['[::1]:4000', true],
    [undefined, true],
    ['evil.example', false],
    ['lyrics.trycloudflare.com', false],
    ['127.0.0.1.evil.example:4000', false],
  ]) {
    let nextCalled = false;
    const res = createResponse();
    localhostOnly(createLocalRequest({ host }), res, () => { nextCalled = true; });
    assert.equal(nextCalled, allowed, String(host));
    if (!allowed) assert.equal(res.statusCode, 403);
  }
});

test('websites cannot rotate secrets or read the join code through the local server', async () => {
  const routes = new Map();
  const app = {
    get: (routePath, ...handlers) => routes.set(`GET ${routePath}`, handlers),
    post: (routePath, ...handlers) => routes.set(`POST ${routePath}`, handlers),
  };
  let rotations = 0;
  registerAdminSecretRoutes(app, {
    localhostOnly,
    secretManager: { rotateJWTSecret: async () => { rotations += 1; return {}; } },
  });
  registerAuthRoutes(app, { secrets: {}, tokenService: {}, localhostOnly });

  for (const origin of ['null', 'https://example.com']) {
    for (const route of ['POST /api/admin/secrets/rotate', 'GET /api/auth/join-code']) {
      const res = await invokeRoute(routes.get(route), createLocalRequest({ origin }));
      assert.equal(res.statusCode, 403, `${route} from ${origin}`);
    }
  }
  assert.equal(rotations, 0);

  const allowed = await invokeRoute(routes.get('GET /api/auth/join-code'), createLocalRequest());
  assert.equal(allowed.statusCode, 200);
});

test('production CORS shares only launcher status with opaque origins', () => {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  const allowedOriginFor = (requestPath, origin) => {
    const headers = {};
    corsMiddleware(
      { method: 'GET', path: requestPath, get: () => origin },
      { setHeader: (name, value) => { headers[name] = value; } },
      () => {},
    );
    return headers['Access-Control-Allow-Origin'];
  };

  try {
    assert.equal(allowedOriginFor('/api/health/ready', 'null'), 'null');
    assert.equal(allowedOriginFor('/api/app/capabilities', 'null'), 'null');
    assert.equal(allowedOriginFor('/api/auth/join-code', 'null'), undefined);
    assert.equal(allowedOriginFor('/api/auth/obs-dock/token', 'null'), undefined);
    assert.equal(allowedOriginFor('/api/auth/join-code', 'https://example.com'), undefined);
    assert.equal(allowedOriginFor('/api/auth/join-code', 'http://127.0.0.1:4000'), 'http://127.0.0.1:4000');
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
});

test('the local dock is the primary controller in Dock Mode and stays so after a token refresh', async () => {
  const previous = process.env.LYRICDISPLAY_OBS_DOCK_LOCAL_AUTH;
  process.env.LYRICDISPLAY_OBS_DOCK_LOCAL_AUTH = '1';

  try {
    const tokenService = createTokenService({
      secrets: {},
      jwtSecret: 'test-current-secret',
      tokenExpiry: '1h',
      adminTokenExpiry: '1h',
    });
    const routes = [];
    registerAuthRoutes({
      post: (routePath, ...handlers) => routes.push({ path: routePath, handlers }),
      get() {},
    }, { secrets: {}, tokenService, localhostOnly });
    const route = (routePath) => routes.find((candidate) => candidate.path === routePath).handlers;

    const issued = await invokeRoute(route('/api/auth/obs-dock/token'), createLocalRequest({
      body: { deviceId: 'obs-device' },
      origin: 'http://127.0.0.1:4000',
    }));
    const refreshed = await invokeRoute(route('/api/auth/refresh'), createLocalRequest({
      body: { token: issued.body.token },
    }));

    const authenticate = createSocketAuthenticator({ verifyToken: tokenService.verifyToken });
    for (const token of [issued.body.token, refreshed.body.token]) {
      const socket = { handshake: { auth: { token }, query: {} } };
      authenticate(socket, (error) => assert.ifError(error));
      assert.equal(socket.userData.isPrimaryController, true);
      assert.equal(socket.userData.permissions.includes('setlist:delete'), true);
      assert.equal(socket.userData.permissions.includes('admin:full'), false);
    }

    // Joining as "obsDock" with a join code (for example from another PC) stays a secondary controller.
    const joined = tokenService.generateToken({
      clientType: 'obsDock',
      deviceId: 'remote-dock',
      permissions: getClientPermissions('obsDock'),
      joinCode: global.controllerJoinCode,
    });
    const remoteSocket = { handshake: { auth: { token: joined }, query: {} } };
    authenticate(remoteSocket, (error) => assert.ifError(error));
    assert.equal(remoteSocket.userData.isPrimaryController, false);
  } finally {
    if (previous === undefined) delete process.env.LYRICDISPLAY_OBS_DOCK_LOCAL_AUTH;
    else process.env.LYRICDISPLAY_OBS_DOCK_LOCAL_AUTH = previous;
  }
});

test('local app-control desktop mode switch reports Electron acknowledgement timeout', async () => {
  const previousSend = process.send;
  const messages = [];
  process.send = (message) => {
    messages.push(message);
    return true;
  };

  try {
    const handlers = createAppControlRoute('/api/app/switch-to-desktop-mode', { appControlTimeoutMs: 10 });
    const res = await invokeRoute(handlers, createLocalRequest({
      origin: 'http://127.0.0.1:4000',
    }));

    assert.equal(res.statusCode, 504);
    assert.match(res.body.error, /timed out/i);
    assert.equal(messages.length, 1);
    assert.equal(messages[0].type, 'switch-to-desktop-mode');
    assert.match(messages[0].requestId, /^app_control_/);
  } finally {
    if (previousSend === undefined) {
      delete process.send;
    } else {
      process.send = previousSend;
    }
  }
});

test('local app-control route asks Electron to switch to desktop mode', async () => {
  const previousSend = process.send;
  const messages = [];
  process.send = (message) => {
    messages.push(message);
    setImmediate(() => {
      process.emit('message', {
        type: 'app-control-response',
        requestId: message.requestId,
        success: true,
      });
    });
    return true;
  };

  try {
    const handlers = createSwitchToDesktopModeRoute();
    const res = await invokeRoute(handlers, createLocalRequest({
      origin: 'http://127.0.0.1:4000',
    }));

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { success: true });
    assert.equal(messages.length, 1);
    assert.equal(messages[0].type, 'switch-to-desktop-mode');
    assert.equal(messages[0].source, 'obs-dock');
    assert.match(messages[0].requestId, /^app_control_/);
  } finally {
    if (previousSend === undefined) {
      delete process.send;
    } else {
      process.send = previousSend;
    }
  }
});

test('local app-control route asks Electron to switch to Dock Mode', async () => {
  const previousSend = process.send;
  const messages = [];
  process.send = (message) => {
    messages.push(message);
    return true;
  };

  try {
    const handlers = createSwitchToDockModeRoute();
    const res = await invokeRoute(handlers, createLocalRequest({
      origin: 'http://127.0.0.1:4000',
    }));

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { success: true });
    assert.deepEqual(messages, [{ type: 'switch-to-dock-mode', source: 'obs-dock' }]);
  } finally {
    if (previousSend === undefined) {
      delete process.send;
    } else {
      process.send = previousSend;
    }
  }
});

test('local app-control Dock Mode switch rejects non-local browser origins', async () => {
  const previousSend = process.send;
  process.send = () => true;

  try {
    const handlers = createSwitchToDockModeRoute();
    const res = await invokeRoute(handlers, createLocalRequest({
      origin: 'https://example.com',
    }));

    assert.equal(res.statusCode, 403);
    assert.match(res.body.error, /local dock page/i);
  } finally {
    if (previousSend === undefined) {
      delete process.send;
    } else {
      process.send = previousSend;
    }
  }
});

test('local app-control capabilities report dock headless auth state', async () => {
  const previousSend = process.send;
  const previousAuth = process.env.LYRICDISPLAY_OBS_DOCK_LOCAL_AUTH;
  process.send = () => true;
  process.env.LYRICDISPLAY_OBS_DOCK_LOCAL_AUTH = '1';

  try {
    const handlers = createAppControlRoute('/api/app/capabilities');
    const res = await invokeRoute(handlers, createLocalRequest({
      origin: 'null',
    }));

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, {
      switchToDesktopMode: true,
      obsDockLocalAuth: true,
    });
  } finally {
    if (previousSend === undefined) {
      delete process.send;
    } else {
      process.send = previousSend;
    }
    if (previousAuth === undefined) {
      delete process.env.LYRICDISPLAY_OBS_DOCK_LOCAL_AUTH;
    } else {
      process.env.LYRICDISPLAY_OBS_DOCK_LOCAL_AUTH = previousAuth;
    }
  }
});

test('local app-control route rejects non-local browser origins', async () => {
  const previousSend = process.send;
  process.send = () => true;

  try {
    const handlers = createSwitchToDesktopModeRoute();
    const res = await invokeRoute(handlers, createLocalRequest({
      origin: 'https://example.com',
    }));

    assert.equal(res.statusCode, 403);
    assert.match(res.body.error, /local dock page/i);
  } finally {
    if (previousSend === undefined) {
      delete process.send;
    } else {
      process.send = previousSend;
    }
  }
});

test('local template route loads saved output templates from user data', async () => {
  const previousUserData = process.env.LYRICDISPLAY_USER_DATA_DIR;
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lyricdisplay-templates-'));

  try {
    process.env.LYRICDISPLAY_USER_DATA_DIR = tempDir;
    const templatesDir = path.join(tempDir, 'UserTemplates');
    await fs.mkdir(templatesDir, { recursive: true });
    await fs.writeFile(path.join(templatesDir, 'output-templates.json'), JSON.stringify([
      { id: 'user-1', name: 'Lower Third', settings: { fontSize: 54 } },
    ]), 'utf8');

    const handlers = createTemplateRoute();
    const res = await invokeRoute(handlers, createTemplateRequest({
      type: 'output',
      origin: 'http://127.0.0.1:4000',
    }));

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.deepEqual(res.body.templates, [
      { id: 'user-1', name: 'Lower Third', settings: { fontSize: 54 } },
    ]);
  } finally {
    if (previousUserData === undefined) {
      delete process.env.LYRICDISPLAY_USER_DATA_DIR;
    } else {
      process.env.LYRICDISPLAY_USER_DATA_DIR = previousUserData;
    }
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('local template route rejects non-local browser origins', async () => {
  const handlers = createTemplateRoute();
  const res = await invokeRoute(handlers, createTemplateRequest({
    type: 'output',
    origin: 'https://example.com',
  }));

  assert.equal(res.statusCode, 403);
  assert.match(res.body.error, /local LyricDisplay page/i);
});
