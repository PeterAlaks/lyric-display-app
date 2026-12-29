import { isOutputDisplayClientType } from '../config/clientTypes.js';

const normalizeClientPurpose = (value) => {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  return /^[a-z0-9-]{1,48}$/.test(normalized) ? normalized : null;
};

const normalizeClientInstanceId = (value) => {
  if (typeof value !== 'string') return null;
  const normalized = value.trim();
  return /^[a-zA-Z0-9:_-]{1,96}$/.test(normalized) ? normalized : null;
};

export function createSocketAuthenticator({ verifyToken, hasOutput = () => true }) {
  return (socket, next) => {
    if (socket.handshake.query?.token) {
      const error = new Error('Token in query string not allowed');
      error.data = { code: 'AUTH_TOKEN_IN_QUERY' };
      return next(error);
    }

    const token = socket.handshake.auth?.token;

    if (!token) {
      console.warn('Socket connection rejected: missing authentication token');
      const error = new Error('Authentication token required');
      error.data = { code: 'AUTH_TOKEN_REQUIRED' };
      return next(error);
    }

    const decoded = verifyToken(token);
    if (!decoded) {
      console.warn('Socket connection rejected: invalid or expired token');
      const error = new Error('Invalid or expired token');
      error.data = { code: 'AUTH_TOKEN_INVALID' };
      return next(error);
    }

    if (isOutputDisplayClientType(decoded.clientType) && !hasOutput(decoded.clientType)) {
      const error = new Error('Output route unavailable');
      error.data = {
        code: 'OUTPUT_UNAVAILABLE',
        output: decoded.clientType,
      };
      return next(error);
    }

    socket.userData = {
      clientType: decoded.clientType,
      deviceId: decoded.deviceId,
      sessionId: decoded.sessionId,
      permissions: decoded.permissions,
      isPrimaryController: decoded.clientType === 'obsDock' && decoded.primaryController === true,
      connectedAt: Date.now(),
      clientPurpose: normalizeClientPurpose(socket.handshake.auth?.purpose),
      clientInstanceId: normalizeClientInstanceId(socket.handshake.auth?.instanceId),
      isPreview: socket.handshake.auth?.preview === true
    };

    console.log('Socket authenticated:', decoded.clientType, '(' + decoded.deviceId + ')');
    return next();
  };
}
