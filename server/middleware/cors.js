import { isTrustedLocalOrigin } from './localhostOnly.js';

const LAUNCHER_STATUS_PATHS = new Set(['/api/health/ready', '/api/app/capabilities']);

export const corsMiddleware = (req, res, next) => {
  const isDev = process.env.NODE_ENV === 'development' || !process.env.NODE_ENV;
  const origin = req.get('origin');
  // The OBS dock launcher is a file:// page, whose origin is "null". So is any sandboxed iframe,
  // so opaque origins may read launcher status and nothing else.
  const isAllowedOrigin = origin === 'null'
    ? LAUNCHER_STATUS_PATHS.has(req.path)
    : Boolean(origin) && isTrustedLocalOrigin(origin);

  if (isDev) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  } else if (isAllowedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  }
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
};
