const crypto = require("crypto");
const { supabase } = require("../config/supabase");
const env = require("../config/env");
const emailOtpRepository = require("../repositories/emailOtpRepository");
const userRepository = require("../repositories/userRepository");
const mailer = require("../utils/mailer");
const { generateOtp, hashOtp, isMatchingOtp } = require("../utils/otp");
const { AppError } = require("../utils/AppError");
const logger = require("../utils/logger");

const { ttlSeconds, resendCooldownSeconds, maxAttempts } = env.emailOtp;

const OTP_ERROR = Object.freeze({
  expired: "OTP_EXPIRED",
  invalid: "OTP_INVALID",
  attemptsExceeded: "OTP_ATTEMPTS_EXCEEDED",
});

function secondsUntil(isoDate) {
  return Math.max(0, Math.ceil((new Date(isoDate).getTime() - Date.now()) / 1000));
}

function cooldownRemaining(record) {
  const elapsed = Math.floor((Date.now() - new Date(record.last_sent_at).getTime()) / 1000);
  return Math.max(0, resendCooldownSeconds - elapsed);
}

function describeState(record) {
  return {
    expiresInSeconds: secondsUntil(record.expires_at),
    resendAvailableInSeconds: cooldownRemaining(record),
  };
}

function defaultState() {
  return { expiresInSeconds: ttlSeconds, resendAvailableInSeconds: resendCooldownSeconds };
}

async function issueOtp({ userId, email }) {
  const existing = await emailOtpRepository.findByEmail(email);
  if (existing && cooldownRemaining(existing) > 0) {
    return { sent: false, ...describeState(existing) };
  }

  const code = generateOtp();
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();
  await emailOtpRepository.upsert({ email, userId, codeHash: hashOtp(email, code), expiresAt });

  try {
    await mailer.sendOtpEmail({ to: email, code, expiresMinutes: Math.round(ttlSeconds / 60) });
  } catch (err) {
    await emailOtpRepository.deleteByEmail(email).catch(() => {});
    throw new AppError("Gagal mengirim kode verifikasi ke email Anda, silakan coba lagi", 502);
  }

  return { sent: true, ...defaultState() };
}

async function resendOtp(email) {
  const profile = await userRepository.findByEmail(email);
  if (!profile || profile.is_verified !== false) {
    return { sent: false, ...defaultState() };
  }
  return issueOtp({ userId: profile.id, email });
}

async function activateAccount(userId, email, extraAuthAttributes = {}) {
  const { error } = await supabase.auth.admin.updateUserById(userId, { email_confirm: true, ...extraAuthAttributes });
  if (error) {
    logger.error("[emailVerificationService] Gagal mengonfirmasi email di Supabase Auth", { error: error.message });
    throw new AppError("Gagal memverifikasi akun, silakan coba lagi", 500);
  }
  const profile = await userRepository.updateById(userId, { is_verified: true });
  await emailOtpRepository.deleteByEmail(email);
  return profile;
}

async function verifyOtp({ email, code }) {
  const record = await emailOtpRepository.findByEmail(email);
  if (!record) {
    throw new AppError("Kode OTP tidak ditemukan atau sudah kedaluwarsa. Silakan kirim ulang kode.", 400, null, OTP_ERROR.expired);
  }

  if (secondsUntil(record.expires_at) <= 0) {
    await emailOtpRepository.deleteByEmail(email);
    throw new AppError("Kode OTP sudah kedaluwarsa. Silakan kirim ulang kode.", 400, null, OTP_ERROR.expired);
  }

  if (record.attempts >= maxAttempts) {
    await emailOtpRepository.deleteByEmail(email);
    throw new AppError("Terlalu banyak percobaan salah. Silakan kirim ulang kode baru.", 400, null, OTP_ERROR.attemptsExceeded);
  }

  const claimed = await emailOtpRepository.claimAttempt(email, record.attempts);
  if (!claimed) {
    throw new AppError("Permintaan terlalu cepat, silakan coba lagi sebentar lagi", 429);
  }

  if (!isMatchingOtp(email, code, record.code_hash)) {
    const remaining = maxAttempts - (record.attempts + 1);
    if (remaining <= 0) {
      await emailOtpRepository.deleteByEmail(email);
      throw new AppError("Terlalu banyak percobaan salah. Silakan kirim ulang kode baru.", 400, null, OTP_ERROR.attemptsExceeded);
    }
    throw new AppError(`Kode OTP salah. Sisa percobaan: ${remaining}.`, 400, null, OTP_ERROR.invalid);
  }

  await activateAccount(record.user_id, email);
  return { email };
}

async function activateByTrustedProvider(profile) {
  const randomPassword = crypto.randomBytes(32).toString("hex");
  return activateAccount(profile.id, profile.email, { password: randomPassword });
}

module.exports = { issueOtp, resendOtp, verifyOtp, activateByTrustedProvider, OTP_ERROR };
