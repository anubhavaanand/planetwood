const textEncoder = new TextEncoder();

/**
 * Prepends a UTF-8 encoded client ID prefix to an already-encoded protobuf payload.
 *
 * @param {string} id - Recipient client ID prefix.
 * @param {Uint8Array} payloadBytes - Pre-encoded payload bytes.
 * @returns {Uint8Array} Combined `[idBytes][payloadBytes]` frame.
 */
export function frameWithId(id, payloadBytes) {
  const prefix = textEncoder.encode(id);
  const combined = new Uint8Array(prefix.length + payloadBytes.length);
  combined.set(prefix, 0);
  combined.set(payloadBytes, prefix.length);
  return combined;
}

/**
 * Encodes a payload at most once and broadcasts it to all open recipients
 * in `clients` except `senderId`, prepending each recipient's ID prefix.
 *
 * Skips calling `encodeFn` entirely when there are no eligible open recipients.
 *
 * @param {Map<string, { ws?: { readyState?: number, send: (data: Uint8Array) => void } }>} clients
 * @param {() => Uint8Array | null | undefined} encodeFn
 * @param {string} senderId
 * @returns {number} Number of recipients the encoded payload was sent to.
 */
export function encodeOnceAndBroadcast(clients, encodeFn, senderId) {
  if (!clients || typeof encodeFn !== 'function') return 0;

  const recipients = [];
  for (const [id, client] of clients) {
    if (id !== senderId && client?.ws?.readyState === 1) {
      recipients.push([id, client]);
    }
  }

  if (recipients.length === 0) return 0;

  const bytes = encodeFn();
  if (!bytes) return 0;

  for (const [id, client] of recipients) {
    client.ws.send(frameWithId(id, bytes));
  }

  return recipients.length;
}
