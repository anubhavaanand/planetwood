export class ChatSystem {
  constructor({ proximityRadius = 20, rateLimitMs = 2000, maxMessages = 100 } = {}) {
    this.proximityRadius = proximityRadius;
    this.rateLimitMs = rateLimitMs;
    this.maxMessages = maxMessages;
    this.messages = [];
    this.lastSendTime = 0;
    this.onNewMessage = null;
  }

  canSend() {
    const now = Date.now();
    if (now - this.lastSendTime < this.rateLimitMs) return false;
    this.lastSendTime = now;
    return true;
  }

  addMessage(msg) {
    this.messages.push(msg);
    if (this.messages.length > this.maxMessages) {
      this.messages.shift();
    }
    if (this.onNewMessage) this.onNewMessage(msg);
  }

  hasValidPosition(pos) {
    return (
      pos != null &&
      typeof pos === 'object' &&
      Number.isFinite(pos.x) &&
      Number.isFinite(pos.z)
    );
  }

  isInRange(posA, posB) {
    if (!this.hasValidPosition(posA) || !this.hasValidPosition(posB)) {
      return false;
    }
    const dx = posA.x - posB.x;
    const dz = posA.z - posB.z;
    return (dx * dx + dz * dz) <= this.proximityRadius * this.proximityRadius;
  }

  getVisibleMessages(localPos) {
    if (!this.hasValidPosition(localPos)) {
      return [];
    }
    return this.messages.filter(m => this.isInRange(localPos, m?.senderPosition));
  }

  setLocalPosition(pos) {
    this.localPosition = pos;
  }
}
