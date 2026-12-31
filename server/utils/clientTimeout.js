/**
 * Client-side peer timeout in milliseconds.
 * The server stale-client eviction timeout must stay well above this value
 * so the two timers do not race and cause premature disconnects or desync.
 */
export const CLIENT_PEER_TIMEOUT_MS = 3_000;

/**
 * Server-side stale client eviction timeout in milliseconds.
 * Gives comfortable headroom over the 3s client-side peer timeout.
 */
export const SERVER_STALE_CLIENT_TIMEOUT_MS = 10_000;

/**
 * Interval at which the server scans connected clients for staleness.
 */
export const STALE_CLIENT_CLEANUP_INTERVAL_MS = 5_000;

/**
 * Determine whether a client should be evicted as stale.
 *
 * Returns `false` for missing or non-finite timestamps so malformed state does
 * not cause spurious eviction, and uses a strict `>` comparison so a client
 * seen exactly `timeoutMs` ago is kept until inactivity exceeds the timeout.
 *
 * @param {number} lastSeen - Unix timestamp (ms) when the client was last active.
 * @param {number} [now=Date.now()] - Current Unix timestamp (ms).
 * @param {number} [timeoutMs=SERVER_STALE_CLIENT_TIMEOUT_MS] - Eviction timeout (ms).
 * @returns {boolean}
 */
export function shouldEvictStaleClient(
  lastSeen,
  now = Date.now(),
  timeoutMs = SERVER_STALE_CLIENT_TIMEOUT_MS
) {
  if (!Number.isFinite(lastSeen) || !Number.isFinite(now)) {
    return false;
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {
    return false;
  }
  return now - lastSeen > timeoutMs;
}
