const crypto = require("crypto");
const env = require("../config/env");

function generateOtp() {
  return String(crypto.randomInt(0, 1000000)).padStart(6, "0");
}

function hashOtp(email, code) {
  return crypto.createHmac("sha256", env.emailOtp.hashSecret).update(`${email}:${code}`).digest("hex");
}

function isMatchingOtp(email, code, storedHash) {
  const candidate = Buffer.from(hashOtp(email, code), "hex");
  const stored = Buffer.from(String(storedHash), "hex");
  return candidate.length === stored.length && crypto.timingSafeEqual(candidate, stored);
}

module.exports = { generateOtp, hashOtp, isMatchingOtp };
