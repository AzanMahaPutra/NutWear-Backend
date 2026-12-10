const { body } = require("express-validator");

/**
 * Skema validasi request Auth. Reusable, dipasang di route sebelum handleValidation.
 */
const registerValidator = [
  body("namaLengkap").trim().isLength({ min: 3 }).withMessage("Nama lengkap minimal 3 karakter"),
  body("email").trim().isEmail().withMessage("Format email tidak valid"),
  body("password").isLength({ min: 6 }).withMessage("Password minimal 6 karakter"),
  body("noHp").optional().isMobilePhone("id-ID").withMessage("Nomor HP tidak valid"),
];

const verifyOtpValidator = [
  body("email").trim().isEmail().withMessage("Format email tidak valid"),
  body("otp")
    .trim()
    .matches(/^\d{6}$/)
    .withMessage("Kode OTP harus 6 digit angka"),
];

const resendOtpValidator = [body("email").trim().isEmail().withMessage("Format email tidak valid")];

const loginValidator = [
  body("email").trim().isEmail().withMessage("Format email tidak valid"),
  body("password").notEmpty().withMessage("Password wajib diisi"),
];

// UPDATE 11 — Status blokir login: `email` opsional (kosong = cek berdasarkan IP / cookie petunjuk).
// Sengaja TIDAK memakai isEmail: yang diperiksa hanya key rate limit, sama seperti /login yang
// menghitung percobaan SEBELUM format email divalidasi.
const loginStatusValidator = [body("email").optional({ values: "falsy" }).isString().isLength({ max: 254 })];

const forgotPasswordValidator = [body("email").trim().isEmail().withMessage("Format email tidak valid")];

// resetPasswordValidator DIHAPUS — endpoint /auth/reset-password sudah tidak ada
// di backend (lihat authRoutes.js), penggantian password sekarang dilakukan
// langsung di frontend lewat Supabase Auth.

// UPDATE — Login dengan Google: `accessToken` adalah access token Supabase Auth
// hasil OAuth yang sudah selesai diproses di browser (lihat authService.loginWithGoogle).
// `refreshToken` opsional — kalau ada, dipakai backend untuk mengisi cookie
// httpOnly yang sama dengan Login Email & Password (lihat authController.js).
const googleLoginValidator = [
  body("accessToken").trim().notEmpty().withMessage("Token Login Google wajib diisi"),
  body("refreshToken").optional().isString(),
];

module.exports = {
  registerValidator,
  verifyOtpValidator,
  resendOtpValidator,
  loginValidator, loginStatusValidator, forgotPasswordValidator,
  googleLoginValidator,
};
