const test = require('node:test');
const assert = require('node:assert/strict');
const { createAdminToken, verifyAdminToken, passwordMatches } = require('./admin-session');

test('admin sessions are signed and expire', () => {
  const token = createAdminToken('a'.repeat(48), 2000);
  assert.equal(verifyAdminToken('a'.repeat(48), token, 1000), true);
  assert.equal(verifyAdminToken('a'.repeat(48), token, 2000), false);
  assert.equal(verifyAdminToken('b'.repeat(48), token, 1000), false);
});

test('tampered and malformed admin session tokens are rejected', () => {
  const token = createAdminToken('secret', 5000);
  assert.equal(verifyAdminToken('secret', `${token}x`, 0), false);
  assert.equal(verifyAdminToken('secret', 'not-a-token', 0), false);
  assert.equal(verifyAdminToken('secret', null, 0), false);
});

test('password comparison accepts only matching strings', () => {
  assert.equal(passwordMatches('safe-password', 'safe-password'), true);
  assert.equal(passwordMatches('wrong-password', 'safe-password'), false);
  assert.equal(passwordMatches({}, 'safe-password'), false);
});
