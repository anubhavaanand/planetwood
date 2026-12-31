import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const authModuleUrl = pathToFileURL(path.join(repoRoot, 'server/middleware/auth.js')).href;
const require = createRequire(import.meta.url);

function hasJsonWebToken() {
  try {
    require.resolve('jsonwebtoken');
    return true;
  } catch {
    return false;
  }
}

const JWT_STUB_SOURCE = `
import crypto from 'node:crypto';
function b64url(input) {
  return Buffer.from(input).toString('base64url');
}
export function sign(payload, secret, opts = {}) {
  const header = b64url(JSON.stringify({ alg: opts.algorithm || 'HS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify(payload));
  const data = header + '.' + body;
  const sig = crypto.createHmac('sha256', secret).update(data).digest('base64url');
  return data + '.' + sig;
}
export function verify(token, secret, opts = {}) {
  const parts = String(token).split('.');
  if (parts.length !== 3) throw new Error('invalid token');
  const [header, body, sig] = parts;
  const expected = crypto.createHmac('sha256', secret).update(header + '.' + body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new Error('invalid signature');
  }
  const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  if (opts.issuer && payload.iss !== opts.issuer) throw new Error('invalid issuer');
  if (opts.audience && payload.aud !== opts.audience) throw new Error('invalid audience');
  if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) {
    const err = new Error('jwt expired');
    err.name = 'TokenExpiredError';
    throw err;
  }
  return payload;
}
export default { sign, verify };
`;

const USE_STUB = !hasJsonWebToken();

function buildStubHookUrl() {
  const stubUrl = `data:text/javascript;base64,${Buffer.from(JWT_STUB_SOURCE).toString('base64')}`;
  const hookSource = `
import { registerHooks } from 'node:module';
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'jsonwebtoken') {
      return { url: ${JSON.stringify(stubUrl)}, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
`;
  return `data:text/javascript;base64,${Buffer.from(hookSource).toString('base64')}`;
}

const STUB_HOOK_URL = USE_STUB ? buildStubHookUrl() : null;

function runWithEnv(envOverrides, script) {
  const env = { ...process.env };
  delete env.JWT_SECRET;
  delete env.NODE_ENV;
  for (const [k, v] of Object.entries(envOverrides)) {
    if (v === undefined) {
      delete env[k];
    } else {
      env[k] = v;
    }
  }
  const args = [];
  if (STUB_HOOK_URL) {
    args.push('--import', STUB_HOOK_URL);
  }
  args.push('--input-type=module', '-e', script);
  return spawnSync(process.execPath, args, {
    cwd: repoRoot,
    env,
    encoding: 'utf8',
  });
}

describe('JWT_SECRET handling (issue #100)', () => {
  it('fails fast in production when JWT_SECRET is missing', () => {
    const res = runWithEnv(
      { NODE_ENV: 'production', JWT_SECRET: undefined },
      `await import(${JSON.stringify(authModuleUrl)});`
    );
    assert.notEqual(res.status, 0, 'Expected non-zero exit when JWT_SECRET is unset in production');
    assert.match(res.stderr, /JWT_SECRET.*required.*production/i);
  });

  it('fails fast in production when JWT_SECRET is the old default constant', () => {
    const res = runWithEnv(
      { NODE_ENV: 'production', JWT_SECRET: 'planetwood-dev-secret-change-in-production' },
      `await import(${JSON.stringify(authModuleUrl)});`
    );
    assert.notEqual(res.status, 0, 'Expected non-zero exit for known default secret in production');
    assert.match(res.stderr, /JWT_SECRET/i);
  });

  it('fails fast in production when JWT_SECRET is a known weak secret', () => {
    const res = runWithEnv(
      { NODE_ENV: 'production', JWT_SECRET: 'dev-secret' },
      `await import(${JSON.stringify(authModuleUrl)});`
    );
    assert.notEqual(res.status, 0, 'Expected non-zero exit for weak secret in production');
    assert.match(res.stderr, /JWT_SECRET/i);
  });

  it('loads without throwing in development when JWT_SECRET is unset and signs/verifies tokens', () => {
    const res = runWithEnv(
      { NODE_ENV: 'development', JWT_SECRET: undefined },
      `
      const auth = await import(${JSON.stringify(authModuleUrl)});
      const token = auth.generateToken({ id: 'u1', displayName: 'Alice', room: 'main' });
      const payload = auth.verifyToken(token);
      console.log(JSON.stringify({ id: payload.id, token }));
      `
    );
    assert.equal(res.status, 0, `Expected dev import to succeed, stderr: ${res.stderr}`);
    const out = JSON.parse(res.stdout.trim());
    assert.equal(out.id, 'u1');
    assert.ok(out.token.split('.').length === 3);
  });

  it('does not accept tokens forged with the old hardcoded default secret in development', () => {
    const res = runWithEnv(
      { NODE_ENV: 'development', JWT_SECRET: undefined },
      `
      import jwt from 'jsonwebtoken';
      const auth = await import(${JSON.stringify(authModuleUrl)});
      const forged = jwt.sign(
        { id: 'admin', displayName: 'Attacker', room: 'main', iss: 'planetwood-relay', aud: 'planetwood-client' },
        'planetwood-dev-secret-change-in-production',
        { algorithm: 'HS256' }
      );
      let rejected = false;
      try {
        auth.verifyToken(forged);
      } catch (err) {
        rejected = err.code === auth.TokenError.INVALID;
      }
      console.log(JSON.stringify({ rejected }));
      `
    );
    assert.equal(res.status, 0, `Expected dev script to succeed, stderr: ${res.stderr}`);
    const out = JSON.parse(res.stdout.trim());
    assert.equal(out.rejected, true, 'Forged token signed with known dev constant must be rejected');
  });
});
