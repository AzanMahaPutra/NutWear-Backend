/**
 * Konstanta konfigurasi aplikasi yang dibaca dari environment variables.
 * Reusable di seluruh modul (auth service, middleware, dll) supaya
 * tidak ada `process.env.X` tersebar di banyak file.
 */
module.exports = {
  port: process.env.PORT || 4000,
  nodeEnv: process.env.NODE_ENV || "development",
  // FRONTEND_URL boleh berisi beberapa origin dipisah koma (mis. saat frontend juga
  // sempat diakses lewat URL lain selama development) — dipakai oleh CORS di app.js.
  // Nilai pertama juga dipakai sebagai `redirectTo` link email Forgot Password
  // Supabase Auth (lihat authService.requestPasswordReset) — WAJIB sudah terdaftar
  // di Supabase Dashboard → Authentication → URL Configuration → Redirect URLs.
  frontendUrl: process.env.FRONTEND_URL || "http://localhost:3000",
  frontendUrls: (process.env.FRONTEND_URL || "http://localhost:3000")
    .split(",")
    .map((url) => url.trim())
    .filter(Boolean),

  // Vercel membuat URL BARU setiap kali ada preview deployment (per branch,
  // per commit, dst) dengan pola:
  //   https://<nama-project>-<hash-atau-info-branch>-<nama-tim/akun>.vercel.app
  // URL ini SELALU beda dari domain production dan TIDAK MUNGKIN didaftarkan
  // manual satu-satu di FRONTEND_URL setiap kali deploy. Makanya, selain
  // exact-match dari frontendUrls di atas, kita juga percayai origin apa pun
  // yang jelas-jelas milik project Vercel yang sama ini — dicocokkan lewat
  // VERCEL_PROJECT_NAME (nama project di Vercel, contoh: "nut-wear-frontend").
  // Regex ini match:
  //   - https://nut-wear-frontend.vercel.app                     (production)
  //   - https://nut-wear-frontend-git-main-peanuts67.vercel.app  (branch preview)
  //   - https://nut-wear-frontend-<hash>-peanuts67.vercel.app    (commit preview)
  // dan TIDAK match domain vercel.app project lain, jadi tetap aman.
  vercelPreviewOriginRegex: process.env.VERCEL_PROJECT_NAME
    ? new RegExp(`^https:\\/\\/${process.env.VERCEL_PROJECT_NAME}(-[a-z0-9-]+)?\\.vercel\\.app$`)
    : null,

  // URL publik tempat backend ini bisa diakses dari luar (mis. domain Cloudflare Tunnel
  // saat development, atau domain production sebenarnya). Dipakai untuk menampilkan URL
  // Webhook Midtrans yang benar di log saat server start — lihat CHANGELOG.md.
  backendPublicUrl: (process.env.BACKEND_PUBLIC_URL || `http://localhost:${process.env.PORT || 4000}`).replace(
    /\/$/,
    ""
  ),

  // "1"/"true" jika backend berjalan di belakang reverse proxy/tunnel (Cloudflare Tunnel,
  // ngrok, dst) supaya Express menghormati header X-Forwarded-* (IP asli untuk rate
  // limiter, req.protocol/secure, dll). Tanpa ini, express-rate-limit akan melempar error
  // ERR_ERL_UNEXPECTED_X_FORWARDED_FOR begitu request lewat Cloudflare Tunnel membawa
  // header X-Forwarded-For.
  // Di Vercel (env VERCEL otomatis diisi) proxy SELALU ada di depan Express, jadi
  // trust proxy diaktifkan otomatis — tanpa ini `req.ip` = IP proxy Vercel dan SEMUA
  // user akan berbagi satu bucket rate limit.
  trustProxy: Boolean(process.env.VERCEL) || ["1", "true"].includes((process.env.TRUST_PROXY || "0").toLowerCase()),

  // Penyimpanan counter rate limit login: "supabase" (terpusat, konsisten antar
  // instance serverless) atau "memory" (per-proses). Default: supabase di
  // production/Vercel, memory di lokal. Bisa dipaksa lewat RATE_LIMIT_STORE.
  rateLimitStore: (
    process.env.RATE_LIMIT_STORE ||
    (process.env.VERCEL || process.env.NODE_ENV === "production" ? "supabase" : "memory")
  ).toLowerCase(),

  // CATATAN MIGRASI SUPABASE AUTH: konfigurasi `jwt.*` (JWT_ACCESS_SECRET, dst) dan
  // `passwordReset.*` sudah TIDAK dipakai lagi sejak migrasi ke Supabase Auth bawaan.
  // `smtp.*` dipakai kembali khusus untuk email OTP verifikasi pendaftaran.

  smtp: {
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT) || 587,
    secure: ["1", "true"].includes((process.env.SMTP_SECURE || "false").toLowerCase()),
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
    from: process.env.SMTP_FROM,
  },

  emailOtp: {
    ttlSeconds: 5 * 60,
    resendCooldownSeconds: 60,
    maxAttempts: 5,
    hashSecret: process.env.OTP_HASH_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || "",
  },

  midtrans: {
    serverKey: process.env.MIDTRANS_SERVER_KEY,
    clientKey: process.env.MIDTRANS_CLIENT_KEY,
    isProduction: process.env.MIDTRANS_IS_PRODUCTION === "true",
  },
};
