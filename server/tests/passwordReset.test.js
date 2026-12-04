/**
 * Unit/controller tests for Password Reset flow using node:test + mocked Mongoose models/mailer.
 * Run: node --test tests/passwordReset.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const Module = require('node:module');

// In-memory stores
const users = new Map();
const tokens = new Map();
const sentEmails = [];

function resetStores() {
  users.clear();
  tokens.clear();
  sentEmails.length = 0;
}

// Mock User, PasswordResetToken, and mailer before requiring authcontroller
const mockUserModel = {
  findOne({ email }) {
    const u = [...users.values()].find((x) => x.email === email) || null;
    return {
      select: async () => u,
    };
  },
  async findById(id) {
    return users.get(String(id)) || null;
  },
};
mockUserModel.findById = (id) => ({
  select: async () => users.get(String(id)) || null,
});

const mockTokenModel = {
  async deleteMany({ userId, usedAt }) {
    for (const [k, v] of tokens.entries()) {
      if (String(v.userId) === String(userId) && v.usedAt === usedAt) {
        tokens.delete(k);
      }
    }
  },
  async create(doc) {
    const rec = {
      ...doc,
      async save() {
        tokens.set(this.tokenHash, this);
      },
    };
    tokens.set(doc.tokenHash, rec);
    return rec;
  },
  async findOne({ tokenHash, usedAt, expiresAt }) {
    const rec = tokens.get(tokenHash);
    if (!rec) return null;
    if (usedAt === null && rec.usedAt !== null) return null;
    if (expiresAt?.$gt && !(rec.expiresAt > expiresAt.$gt)) return null;
    return rec;
  },
};

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === '../models/user') return mockUserModel;
  if (request === '../models/PasswordResetToken') return mockTokenModel;
  if (request === '../lib/mailer') {
    return {
      sendMail: async (msg) => {
        sentEmails.push(msg);
        return { delivered: true };
      },
    };
  }
  return origLoad.apply(this, arguments);
};

const { forgotPassword, resetPassword, _resetRateLimitsForTests } = require('../controllers/authcontroller');

function makeRes() {
  const out = { statusCode: 200, body: null };
  return {
    status(c) {
      out.statusCode = c;
      return this;
    },
    json(b) {
      out.body = b;
      return out;
    },
    out,
  };
}

function runController(fn, body, ip = '1.2.3.4') {
  return new Promise((resolve) => {
    const req = { body, ip, headers: {} };
    const res = makeRes();
    let nextCalled = false;
    fn(req, res, (err) => {
      nextCalled = true;
      resolve({ statusCode: err?.statusCode || 500, body: { success: false, message: err?.message } });
    });
    setImmediate(() => {
      if (!nextCalled && res.out.body !== null) resolve(res.out);
    });
  });
}

test('1. Valid reset flow: hashes token, updates password, invalidates old sessions, marks token used', async () => {
  resetStores();
  _resetRateLimitsForTests();
  users.set('u1', {
    _id: 'u1',
    name: 'Alice',
    email: 'alice@example.com',
    password: 'old-hashed-password',
    authProvider: 'local',
    tokenVersion: 0,
    async save() {},
  });

  const r1 = await runController(forgotPassword, { email: 'alice@example.com' });
  assert.equal(r1.statusCode, 200);
  assert.match(r1.body.message, /If an account exists/);
  assert.equal(sentEmails.length, 1);

  const rawMatch = sentEmails[0].text.match(/token=([a-f0-9]{64})/);
  assert.ok(rawMatch, 'Reset email must include raw 64-hex token');
  const rawToken = rawMatch[1];
  const expectedHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  assert.ok(tokens.has(expectedHash), 'DB must store SHA-256 hash, not raw token');
  assert.equal(tokens.has(rawToken), false);

  const r2 = await runController(resetPassword, { token: rawToken, password: 'NewStrongPassword!9' });
  assert.equal(r2.statusCode, 200);
  assert.equal(users.get('u1').password, 'NewStrongPassword!9');
  assert.equal(users.get('u1').tokenVersion, 1);
  assert.ok(tokens.get(expectedHash).usedAt instanceof Date);
  assert.equal(sentEmails.length, 2, 'Confirmation email must be sent');
});

test('2. Expired token is rejected', async () => {
  resetStores();
  _resetRateLimitsForTests();
  const raw = crypto.randomBytes(32).toString('hex');
  const hash = crypto.createHash('sha256').update(raw).digest('hex');
  tokens.set(hash, {
    userId: 'u1',
    tokenHash: hash,
    expiresAt: new Date(Date.now() - 1000),
    usedAt: null,
  });

  const r = await runController(resetPassword, { token: raw, password: 'NewPassword123' });
  assert.equal(r.statusCode, 400);
  assert.match(r.body.message, /invalid or has expired/i);
});

test('3. Reused token is rejected', async () => {
  resetStores();
  _resetRateLimitsForTests();
  const raw = crypto.randomBytes(32).toString('hex');
  const hash = crypto.createHash('sha256').update(raw).digest('hex');
  tokens.set(hash, {
    userId: 'u1',
    tokenHash: hash,
    expiresAt: new Date(Date.now() + 60000),
    usedAt: new Date(),
  });

  const r = await runController(resetPassword, { token: raw, password: 'NewPassword123' });
  assert.equal(r.statusCode, 400);
});

test('4. Tampered token is rejected', async () => {
  resetStores();
  _resetRateLimitsForTests();
  const raw = 'f'.repeat(64);
  const r = await runController(resetPassword, { token: raw, password: 'NewPassword123' });
  assert.equal(r.statusCode, 400);
});

test('5. Non-existent email returns identical generic 200 response and sends no email', async () => {
  resetStores();
  _resetRateLimitsForTests();
  const r = await runController(forgotPassword, { email: 'nobody@example.com' });
  assert.equal(r.statusCode, 200);
  assert.match(r.body.message, /If an account exists/);
  assert.equal(sentEmails.length, 0);
});

test('6. Rate limiting blocks 6th forgot-password request within 1 hour', async () => {
  resetStores();
  _resetRateLimitsForTests();
  for (let i = 0; i < 5; i += 1) {
    const ok = await runController(forgotPassword, { email: `user${i}@example.com` }, '9.9.9.9');
    assert.equal(ok.statusCode, 200);
  }
  const blocked = await runController(forgotPassword, { email: 'user6@example.com' }, '9.9.9.9');
  assert.equal(blocked.statusCode, 429);
});

test('7. Google-only account sends Google Sign-In guidance and creates no reset token', async () => {
  resetStores();
  _resetRateLimitsForTests();
  users.set('g1', {
    _id: 'g1',
    name: 'Gina',
    email: 'gina@example.com',
    password: null,
    authProvider: 'google',
    tokenVersion: 0,
  });

  const r = await runController(forgotPassword, { email: 'gina@example.com' });
  assert.equal(r.statusCode, 200);
  assert.equal(tokens.size, 0);
  assert.equal(sentEmails.length, 1);
  assert.match(sentEmails[0].text, /Google Sign-In/i);
});
