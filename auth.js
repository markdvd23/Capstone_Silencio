import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import dotenv from "dotenv";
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

// Creates a signed token containing the user's id, email, and role.
export function signToken(user) {
  return jwt.sign(
    { id: user.id, email: user.email, role: user.role },
    SECRET,
    { expiresIn: "8h" }
  );
}