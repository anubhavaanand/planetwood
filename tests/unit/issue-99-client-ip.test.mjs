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

describe('getClientIp - edge cases', () => {
  it('returns "unknown" when req, socket, or headers are missing', () => {
    assert.equal(getClientIp(undefined), 'unknown');
    assert.equal(getClientIp(null), 'unknown');
    assert.equal(getClientIp({}), 'unknown');
    assert.equal(getClientIp({}, { trustProxy: true }), 'unknown');
  });

  it('does not enable proxy trust for non-"true" TRUST_PROXY env values', () => {
    const req = {
      socket: { remoteAddress: '198.51.100.10' },
      headers: { 'x-forwarded-for': '203.0.113.1' },
    };

    for (const val of ['false', '0', '1', 'yes', '']) {
      process.env.TRUST_PROXY = val;
      assert.equal(getClientIp(req), '198.51.100.10', `TRUST_PROXY=${JSON.stringify(val)}`);
    }
  });

  it('handles comma-separated spoofed XFF list with whitespace and trailing commas', () => {
    const req = {
      socket: { remoteAddress: '10.0.0.1' },
      headers: { 'x-forwarded-for': '  1.1.1.1 , 2.2.2.2,  203.0.113.55 ,  ' },
    };

    assert.equal(getClientIp(req, { trustProxy: true }), '203.0.113.55');
  });

  it('skips invalid entries in XFF and falls back to socket IP when none are valid', () => {
    const withTrailingGarbage = {
      socket: { remoteAddress: '10.0.0.1' },
      headers: { 'x-forwarded-for': '203.0.113.8, not-an-ip, <script>' },
    };
    assert.equal(getClientIp(withTrailingGarbage, { trustProxy: true }), '203.0.113.8');

    const allGarbage = {
      socket: { remoteAddress: '10.0.0.1' },
      headers: { 'x-forwarded-for': 'spoofed, invalid, ::::' },
    };
    assert.equal(getClientIp(allGarbage, { trustProxy: true }), '10.0.0.1');
  });

  it('supports array x-forwarded-for header values and mixed-case header names', () => {
    const arrayReq = {
      socket: { remoteAddress: '10.0.0.1' },
      headers: { 'x-forwarded-for': ['192.0.2.1', '198.51.100.7, 203.0.113.9'] },
    };
    assert.equal(getClientIp(arrayReq, { trustProxy: true }), '203.0.113.9');

    const mixedCaseReq = {
      socket: { remoteAddress: '10.0.0.1' },
      headers: { 'X-Forwarded-For': '192.0.2.1, 203.0.113.12' },
    };
    assert.equal(getClientIp(mixedCaseReq, { trustProxy: true }), '203.0.113.12');
  });

  it('handles IPv4, IPv6, and IPv4-mapped IPv6 addresses consistently', () => {
    assert.equal(
      getClientIp({ socket: { remoteAddress: '::1' }, headers: {} }),
      '::1'
    );
    assert.equal(
      getClientIp({ socket: { remoteAddress: '2001:db8::1' }, headers: {} }),
      '2001:db8::1'
    );
    assert.equal(
      getClientIp({ socket: { remoteAddress: '::ffff:192.0.2.10' }, headers: {} }),
      '192.0.2.10'
    );
    assert.equal(
      getClientIp(
        {
          socket: { remoteAddress: '::1' },
          headers: { 'x-forwarded-for': '203.0.113.1, 2001:db8:85a3::8a2e:370:7334' },
        },
        { trustProxy: true }
      ),
      '2001:db8:85a3::8a2e:370:7334'
    );
    assert.equal(
      getClientIp(
        {
          socket: { remoteAddress: '::1' },
          headers: { 'x-forwarded-for': '203.0.113.1, ::FFFF:198.51.100.3' },
        },
        { trustProxy: true }
      ),
      '198.51.100.3'
    );
  });

  it('returns "unknown" when socket remoteAddress is invalid and trustProxy is disabled', () => {
    assert.equal(
      getClientIp({
        socket: { remoteAddress: 'not-a-valid-ip' },
        headers: { 'x-forwarded-for': '203.0.113.1' },
      }),
      'unknown'
    );
  });
});
