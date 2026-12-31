import { isIP } from 'node:net';

/**
 * Normalize and validate an IP address string.
 * Unwraps IPv4-mapped IPv6 addresses (e.g. `::ffff:127.0.0.1` -> `127.0.0.1`)
 * so equivalent addresses share the same rate-limit bucket.
 *
 * @param {unknown} value
 * @returns {string} Valid normalized IP string, or empty string if invalid.
 */
function normalizeIp(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  const unwrapped = trimmed.toLowerCase().startsWith('::ffff:') && isIP(trimmed.slice(7)) === 4
    ? trimmed.slice(7)
    : trimmed;
  return isIP(unwrapped) ? unwrapped : '';
}

/**
 * Extract the client IP address from a WebSocket upgrade request.
 *
 * By default (`trustProxy` disabled), `x-forwarded-for` is ignored because it
 * can be spoofed by clients to bypass per-IP rate limits. Only when
 * `TRUST_PROXY=true` (or `{ trustProxy: true }`) is the header parsed, taking
 * the right-most valid IP appended by the trusted reverse proxy.
 *
 * @param {object} req - Incoming HTTP upgrade request
 * @param {{ trustProxy?: boolean }} [options]
 * @returns {string}
 */
export function getClientIp(req, { trustProxy = process.env.TRUST_PROXY === 'true' } = {}) {
  const socketIp = normalizeIp(req?.socket?.remoteAddress);

  if (trustProxy) {
    const xff = req?.headers?.['x-forwarded-for'] ?? req?.headers?.['X-Forwarded-For'];
    const rawXff = Array.isArray(xff) ? xff.join(',') : xff;
    if (typeof rawXff === 'string') {
      const candidates = rawXff
        .split(',')
        .map((entry) => normalizeIp(entry))
        .filter(Boolean);
      if (candidates.length > 0) {
        return candidates[candidates.length - 1];
      }
    }
  }

  return socketIp || 'unknown';
}
