import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import dotenv from "dotenv";
import * as otplib from "otplib";
import QRCode from "qrcode";
dotenv.config();

const SECRET = process.env.JWT_SECRET;

// Hashes a plain password (one-way; never reversible).
export async function hashPassword(plain) {
  return bcrypt.hash(plain, 10);
}

// Compares a plain password against a stored hash.
export async function verifyPassword(plain, hash) {
  return bcrypt.compare(plain, hash);
}

// Creates a signed token containing the user's id, email, role, and the
// building they are assigned to. Staff are scoped to that building server-side,
// so it has to travel in the token rather than be re-read per request.
export function signToken(user, extraClaims = {}, options = {}) {
  return jwt.sign(
    {
      id: user.id,
      email: user.email,
      role: user.role,
      building_id: user.building_id ?? null,
      ...extraClaims,
    },
    SECRET,
    { expiresIn: "8h", ...options }
  );
}

export function createMfaSecret() {
  return otplib.generateSecret();
}

export function buildOtpAuthUrl(user, secret) {
  return otplib.generateURI({
    secret,
    label: user.email,
    issuer: "Silencio",
  });
}

// Returns a real boolean.
//
// otplib's verifySync does not return true/false — it returns a result object,
// {valid: true, delta, epoch, ...} or {valid: false}. Both are objects, and
// every object is truthy, so callers written as `if (!verifyMfaCode(...))`
// never rejected anything: any six-digit code passed. Two-factor authentication
// appeared to work and verified nothing.
//
// It also throws on malformed input ("Token must be 6 digits") rather than
// returning a falsy value, so a stray code would surface as a 500 instead of
// "invalid code". Both are handled here so callers can rely on a boolean.
export function verifyMfaCode(secret, code) {
  const token = String(code || "").replace(/\s+/g, "");
  if (!/^\d{6}$/.test(token)) return false;
  try {
    const result = otplib.verifySync({ token, secret });
    return result === true || result?.valid === true;
  } catch {
    return false;
  }
}

export async function buildQrDataUrl(otpauthUrl) {
  return QRCode.toDataURL(otpauthUrl);
}