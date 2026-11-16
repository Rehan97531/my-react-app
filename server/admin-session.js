const { createHmac, createHash, timingSafeEqual } = require('crypto');

function signature(secret, payload) {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}

function createAdminToken(secret, expiresAt) {
  const payload = Buffer.from(JSON.stringify({ expiresAt })).toString('base64url');
  return `${payload}.${signature(secret, payload)}`;
}

function verifyAdminToken(secret, token, now = Date.now()) {
  if (typeof token !== 'string') return false;
  const separator = token.lastIndexOf('.');
  if (separator < 1) return false;
  const payload = token.slice(0, separator);
  let suppliedSignature;
  let expectedSignature;
  try {
    suppliedSignature = Buffer.from(token.slice(separator + 1), 'base64url');
    expectedSignature = Buffer.from(signature(secret, payload), 'base64url');
  } catch { return false; }
  if (suppliedSignature.length !== expectedSignature.length || !timingSafeEqual(suppliedSignature, expectedSignature)) return false;
  try {
    const session = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return Number.isFinite(session.expiresAt) && session.expiresAt > now;
  } catch { return false; }
}

function passwordMatches(candidate, configured) {
  if (typeof candidate !== 'string' || typeof configured !== 'string') return false;
  return timingSafeEqual(createHash('sha256').update(candidate).digest(), createHash('sha256').update(configured).digest());
}

module.exports = { createAdminToken, verifyAdminToken, passwordMatches };
