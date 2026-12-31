import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ChatSystem } from '../../src/systems/ChatSystem.js';

describe('ChatSystem proximity checks (issue #92)', () => {
  describe('isInRange', () => {
    it('returns true when positions are within proximityRadius', () => {
      const chat = new ChatSystem({ proximityRadius: 20 });
      assert.equal(chat.isInRange({ x: 0, z: 0 }, { x: 10, z: 10 }), true);
    });

    it('returns false when positions are outside proximityRadius', () => {
      const chat = new ChatSystem({ proximityRadius: 20 });
      assert.equal(chat.isInRange({ x: 0, z: 0 }, { x: 25, z: 0 }), false);
    });

    it('returns false when either position is missing or null', () => {
      const chat = new ChatSystem({ proximityRadius: 20 });
      assert.equal(chat.isInRange(undefined, { x: 0, z: 0 }), false);
      assert.equal(chat.isInRange({ x: 0, z: 0 }, undefined), false);
      assert.equal(chat.isInRange(null, { x: 0, z: 0 }), false);
      assert.equal(chat.isInRange({ x: 0, z: 0 }, null), false);
    });

    it('returns false when x or z coordinate is missing or NaN', () => {
      const chat = new ChatSystem({ proximityRadius: 20 });
      assert.equal(chat.isInRange({ x: 0 }, { x: 0, z: 0 }), false);
      assert.equal(chat.isInRange({ z: 0 }, { x: 0, z: 0 }), false);
      assert.equal(chat.isInRange({ x: 0, z: 0 }, { x: 0 }), false);
      assert.equal(chat.isInRange({ x: 0, z: 0 }, { z: 0 }), false);
      assert.equal(chat.isInRange({ x: NaN, z: 0 }, { x: 0, z: 0 }), false);
      assert.equal(chat.isInRange({ x: 0, z: 0 }, { x: 0, z: NaN }), false);
    });
  });

  describe('getVisibleMessages', () => {
    it('includes in-range messages and excludes out-of-range messages', () => {
      const chat = new ChatSystem({ proximityRadius: 20 });
      const near = { id: 'near', text: 'hi', senderPosition: { x: 5, z: 5 } };
      const far = { id: 'far', text: 'yo', senderPosition: { x: 50, z: 50 } };
      chat.addMessage(near);
      chat.addMessage(far);

      assert.deepEqual(chat.getVisibleMessages({ x: 0, z: 0 }), [near]);
    });

    it('excludes messages with missing, null, NaN, or partial senderPosition instead of defaulting to (0,0)', () => {
      const chat = new ChatSystem({ proximityRadius: 20 });
      const valid = { id: 'valid', text: 'ok', senderPosition: { x: 2, z: 3 } };
      chat.addMessage({ id: 'missing', text: 'no pos' });
      chat.addMessage({ id: 'null', text: 'null pos', senderPosition: null });
      chat.addMessage({ id: 'nan-x', text: 'nan x', senderPosition: { x: NaN, z: 0 } });
      chat.addMessage({ id: 'nan-z', text: 'nan z', senderPosition: { x: 0, z: NaN } });
      chat.addMessage({ id: 'only-x', text: 'only x', senderPosition: { x: 0 } });
      chat.addMessage({ id: 'only-z', text: 'only z', senderPosition: { z: 0 } });
      chat.addMessage(valid);

      assert.deepEqual(chat.getVisibleMessages({ x: 0, z: 0 }), [valid]);
    });

    it('returns empty array when localPos is missing, null, NaN, or partial', () => {
      const chat = new ChatSystem({ proximityRadius: 20 });
      chat.addMessage({ id: 'origin', text: 'at origin', senderPosition: { x: 0, z: 0 } });

      assert.deepEqual(chat.getVisibleMessages(undefined), []);
      assert.deepEqual(chat.getVisibleMessages(null), []);
      assert.deepEqual(chat.getVisibleMessages({ x: NaN, z: 0 }), []);
      assert.deepEqual(chat.getVisibleMessages({ x: 0 }), []);
      assert.deepEqual(chat.getVisibleMessages({ z: 0 }), []);
    });
  });
});
