import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { getClientIp } from '../../server/utils/clientIp.js';

const ORIGINAL_TRUST_PROXY = process.env.TRUST_PROXY;

afterEach(() => {
  if (ORIGINAL_TRUST_PROXY === undefined) {
    delete process.env.TRUST_PROXY;
  } else {
    process.env.TRUST_PROXY = ORIGINAL_TRUST_PROXY;
  }
});

describe('getClientIp - proxy trust and x-forwarded-for handling', () => {
  it('ignores x-forwarded-for by default and returns socket remoteAddress', () => {
    delete process.env.TRUST_PROXY;
    const req = {
      socket: { remoteAddress: '198.51.100.10' },
      headers: { 'x-forwarded-for': '203.0.113.1, 192.0.2.5' },
    };

    assert.equal(getClientIp(req), '198.51.100.10');
  });

  it('ignores x-forwarded-for even when socket remoteAddress is missing and trustProxy is false', () => {
    const req = {
      socket: {},
      headers: { 'x-forwarded-for': '203.0.113.99' },
    };

    assert.equal(getClientIp(req, { trustProxy: false }), 'unknown');
  });

  it('uses the right-most hop from x-forwarded-for when TRUST_PROXY=true', () => {
    process.env.TRUST_PROXY = 'true';
    const req = {
      socket: { remoteAddress: '10.0.0.1' },
      headers: { 'x-forwarded-for': '203.0.113.5, 198.51.100.42' },
    };

    assert.equal(getClientIp(req), '198.51.100.42');
  });

  it('uses the right-most hop when trustProxy option is explicitly true', () => {
    delete process.env.TRUST_PROXY;
    const req = {
      socket: { remoteAddress: '10.0.0.1' },
      headers: { 'x-forwarded-for': '1.2.3.4, 5.6.7.8, 192.0.2.77' },
    };

    assert.equal(getClientIp(req, { trustProxy: true }), '192.0.2.77');
  });

  it('falls back to socket remoteAddress when trustProxy is true and x-forwarded-for is absent', () => {
    const req = {
      socket: { remoteAddress: '198.51.100.20' },
      headers: {},
    };

    assert.equal(getClientIp(req, { trustProxy: true }), '198.51.100.20');
  });
});
