const LOOPBACK_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  '0:0:0:0:0:0:0:1',
]);

const normalizeLoopbackCandidate = (value) => {
  if (!value || typeof value !== 'string') return '';
  return value.trim().toLowerCase().replace(/^\[(.*)\]$/, '$1').replace(/^::ffff:/, '');
};

const isLoopbackRequest = (req) => {
  const candidates = [
    req.ip,
    req.socket?.remoteAddress,
    req.connection?.remoteAddress,
  ];

  return candidates.some((candidate) => LOOPBACK_HOSTS.has(normalizeLoopbackCandidate(candidate)));
};

// A tunnel or a rebound DNS name also connects from loopback, but still carries its own Host.
const hasLoopbackHost = (req) => {
  const host = req.get?.('host');
  if (!host) return true;
  try {
    return LOOPBACK_HOSTS.has(normalizeLoopbackCandidate(new URL(`http://${host}`).hostname));
  } catch {
    return false;
  }
};

/**
 * Whether a request came from a LyricDisplay page on this computer, or from a non-browser client
 * that sends no Origin. "null" is refused: any website can produce it from a sandboxed iframe.
 */
export const isTrustedLocalOrigin = (origin) => {
  if (!origin) return true;
  try {
    const url = new URL(origin);
    return url.protocol === 'http:' && LOOPBACK_HOSTS.has(normalizeLoopbackCandidate(url.hostname));
  } catch {
    return false;
  }
};

export const localhostOnly = (req, res, next) => {
  if (isLoopbackRequest(req) && hasLoopbackHost(req)) return next();
  return res.status(403).json({ error: 'Local access only' });
};
