process.env.NODE_ENV = "test";
process.env.SUPABASE_URL = "http://fake.supabase.local";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test";
process.env.SUPABASE_ANON_KEY = "anon-test";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const src = (p) => path.resolve(__dirname, "../src", p);
const stub = (p, exports) => {
  const resolved = require.resolve(src(p));
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
};

const otps = new Map();
const profiles = new Map();
const authUsers = new Map();
const sentMails = [];
let mailShouldFail = false;
let seq = 0;

stub("repositories/emailOtpRepository.js", {
  findByEmail: async (email) => (otps.has(email) ? { ...otps.get(email) } : null),
  upsert: async ({ email, userId, codeHash, expiresAt }) => {
    otps.set(email, {
      email,
      user_id: userId,
      code_hash: codeHash,
      expires_at: expiresAt,
      last_sent_at: new Date().toISOString(),
      attempts: 0,
    });
  },
  claimAttempt: async (email, current) => {
    const row = otps.get(email);
    if (!row || row.attempts !== current) return false;
    row.attempts = current + 1;
    return true;
  },
  deleteByEmail: async (email) => {
    otps.delete(email);
  },
});

stub("repositories/userRepository.js", {
  findByEmail: async (email) => [...profiles.values()].find((p) => p.email === email) || null,
  findById: async (id) => profiles.get(id) || null,
  create: async ({ id, namaLengkap, email, noHp, isVerified }) => {
    const row = { id, nama_lengkap: namaLengkap, email, no_hp: noHp, role: "customer", is_verified: isVerified ?? true };
    profiles.set(id, row);
    return row;
  },
  updateById: async (id, fields) => {
    Object.assign(profiles.get(id), fields);
    return profiles.get(id);
  },
});

stub("config/supabase.js", {
  supabase: {
    auth: {
      admin: {
        createUser: async ({ email, password }) => {
          if ([...authUsers.values()].some((u) => u.email === email)) {
            return { data: null, error: { status: 422, message: "User already registered" } };
          }
          const id = `u-${++seq}`;
          authUsers.set(id, { id, email, password, confirmed: false });
          return { data: { user: { id } }, error: null };
        },
        updateUserById: async (id, attrs) => {
          const u = authUsers.get(id);
          if (attrs.password) u.password = attrs.password;
          if (typeof attrs.email_confirm === "boolean") u.confirmed = attrs.email_confirm;
          return { data: { user: u }, error: null };
        },
        deleteUser: async (id) => {
          authUsers.delete(id);
          return { error: null };
        },
      },
    },
  },
  supabaseAuth: {
    auth: {
      signInWithPassword: async ({ email, password }) => {
        const u = [...authUsers.values()].find((x) => x.email === email);
        if (!u || u.password !== password) {
          return { data: null, error: { code: "invalid_credentials", message: "Invalid login credentials" } };
        }
        if (!u.confirmed) return { data: null, error: { code: "email_not_confirmed", message: "Email not confirmed" } };
        return { data: { user: { id: u.id, email: u.email }, session: { access_token: "a", refresh_token: "r" } }, error: null };
      },
    },
  },
});

stub("utils/mailer.js", {
  sendOtpEmail: async ({ to, code }) => {
    if (mailShouldFail) throw new Error("smtp down");
    sentMails.push({ to, code });
  },
  sendPasswordResetEmail: async () => {},
});

const authService = require(src("services/authService.js"));

const payload = { namaLengkap: "Budi Santoso", email: "Budi@Mail.com", password: "rahasia1", noHp: "081234567890" };
const lastCode = () => sentMails[sentMails.length - 1].code;
const rejectsWith = (promise, { statusCode, code }) =>
  assert.rejects(
    promise,
    (err) => (statusCode === undefined || err.statusCode === statusCode) && (code === undefined || err.code === code)
  );
const expireCooldown = (email) => {
  otps.get(email).last_sent_at = new Date(Date.now() - 61 * 1000).toISOString();
};

test.beforeEach(() => {
  otps.clear();
  profiles.clear();
  authUsers.clear();
  sentMails.length = 0;
  mailShouldFail = false;
});

test("register membuat akun pending, mengirim OTP 6 digit, dan email dinormalisasi", async () => {
  const result = await authService.register(payload);
  assert.equal(result.email, "budi@mail.com");
  assert.equal(result.sent, true);
  assert.equal(result.expiresInSeconds, 300);
  assert.equal(result.resendAvailableInSeconds, 60);
  assert.equal(sentMails.length, 1);
  assert.match(lastCode(), /^\d{6}$/);
  const profile = [...profiles.values()][0];
  assert.equal(profile.is_verified, false);
  assert.equal([...authUsers.values()][0].confirmed, false);
});

test("kode OTP tidak disimpan sebagai plaintext", async () => {
  await authService.register(payload);
  const row = otps.get("budi@mail.com");
  assert.notEqual(row.code_hash, lastCode());
  assert.equal(row.code_hash.length, 64);
});

test("login sebelum verifikasi ditolak 403 EMAIL_NOT_VERIFIED, password salah tetap 401", async () => {
  await authService.register(payload);
  await rejectsWith(authService.login({ email: "budi@mail.com", password: "rahasia1" }), {
    statusCode: 403,
    code: "EMAIL_NOT_VERIFIED",
  });
  await rejectsWith(authService.login({ email: "budi@mail.com", password: "salah" }), { statusCode: 401 });
});

test("login juga ditolak bila Supabase mengizinkan sign-in tapi profil belum terverifikasi", async () => {
  await authService.register(payload);
  [...authUsers.values()][0].confirmed = true;
  await rejectsWith(authService.login({ email: "budi@mail.com", password: "rahasia1" }), {
    statusCode: 403,
    code: "EMAIL_NOT_VERIFIED",
  });
});

test("OTP benar mengaktifkan akun, menghapus OTP, lalu login berhasil", async () => {
  await authService.register(payload);
  await authService.verifyEmailOtp({ email: "Budi@Mail.com", otp: lastCode() });
  assert.equal([...profiles.values()][0].is_verified, true);
  assert.equal([...authUsers.values()][0].confirmed, true);
  assert.equal(otps.size, 0);
  const session = await authService.login({ email: "budi@mail.com", password: "rahasia1" });
  assert.equal(session.user.email, "budi@mail.com");
});

test("OTP hanya bisa dipakai sekali", async () => {
  await authService.register(payload);
  const code = lastCode();
  await authService.verifyEmailOtp({ email: "budi@mail.com", otp: code });
  await rejectsWith(authService.verifyEmailOtp({ email: "budi@mail.com", otp: code }), {
    statusCode: 400,
    code: "OTP_EXPIRED",
  });
});

test("OTP salah ditolak dengan sisa percobaan, dan akun tetap belum terverifikasi", async () => {
  await authService.register(payload);
  const wrong = lastCode() === "000000" ? "111111" : "000000";
  await assert.rejects(authService.verifyEmailOtp({ email: "budi@mail.com", otp: wrong }), (err) => {
    assert.equal(err.statusCode, 400);
    assert.equal(err.code, "OTP_INVALID");
    assert.match(err.message, /Sisa percobaan: 4/);
    return true;
  });
  assert.equal([...profiles.values()][0].is_verified, false);
});

test("OTP hangus setelah 5 kali salah, kode benar sesudahnya tetap ditolak", async () => {
  await authService.register(payload);
  const code = lastCode();
  const wrong = code === "000000" ? "111111" : "000000";
  for (let i = 0; i < 4; i += 1) {
    await rejectsWith(authService.verifyEmailOtp({ email: "budi@mail.com", otp: wrong }), { code: "OTP_INVALID" });
  }
  await rejectsWith(authService.verifyEmailOtp({ email: "budi@mail.com", otp: wrong }), { code: "OTP_ATTEMPTS_EXCEEDED" });
  await rejectsWith(authService.verifyEmailOtp({ email: "budi@mail.com", otp: code }), { code: "OTP_EXPIRED" });
  assert.equal([...profiles.values()][0].is_verified, false);
});

test("OTP kedaluwarsa setelah 5 menit ditolak walau kodenya benar", async () => {
  await authService.register(payload);
  otps.get("budi@mail.com").expires_at = new Date(Date.now() - 1000).toISOString();
  await rejectsWith(authService.verifyEmailOtp({ email: "budi@mail.com", otp: lastCode() }), {
    statusCode: 400,
    code: "OTP_EXPIRED",
  });
  assert.equal([...profiles.values()][0].is_verified, false);
});

test("kirim ulang dalam 60 detik tidak mengirim email dan mengembalikan sisa jeda", async () => {
  await authService.register(payload);
  const result = await authService.resendEmailOtp("budi@mail.com");
  assert.equal(result.sent, false);
  assert.ok(result.resendAvailableInSeconds > 0 && result.resendAvailableInSeconds <= 60);
  assert.equal(sentMails.length, 1);
});

test("kirim ulang setelah 60 detik mengirim kode baru dan kode lama tidak berlaku", async () => {
  await authService.register(payload);
  const oldCode = lastCode();
  expireCooldown("budi@mail.com");
  const result = await authService.resendEmailOtp("budi@mail.com");
  assert.equal(result.sent, true);
  assert.equal(sentMails.length, 2);
  if (oldCode !== lastCode()) {
    await rejectsWith(authService.verifyEmailOtp({ email: "budi@mail.com", otp: oldCode }), { code: "OTP_INVALID" });
  }
  await authService.verifyEmailOtp({ email: "budi@mail.com", otp: lastCode() });
  assert.equal([...profiles.values()][0].is_verified, true);
});

test("daftar ulang dengan email terverifikasi ditolak 409 'Email sudah digunakan'", async () => {
  await authService.register(payload);
  await authService.verifyEmailOtp({ email: "budi@mail.com", otp: lastCode() });
  await assert.rejects(authService.register(payload), (err) => err.statusCode === 409 && err.message === "Email sudah digunakan");
});

test("daftar ulang email yang belum terverifikasi memperbarui data & mengirim OTP baru tanpa error duplikat", async () => {
  await authService.register(payload);
  expireCooldown("budi@mail.com");
  const result = await authService.register({ ...payload, namaLengkap: "Budi Baru", password: "passwordbaru" });
  assert.equal(result.sent, true);
  assert.equal(sentMails.length, 2);
  assert.equal(profiles.size, 1);
  assert.equal([...profiles.values()][0].nama_lengkap, "Budi Baru");
  assert.equal([...authUsers.values()][0].password, "passwordbaru");
  await authService.verifyEmailOtp({ email: "budi@mail.com", otp: lastCode() });
  await authService.login({ email: "budi@mail.com", password: "passwordbaru" });
});

test("daftar ulang dalam masa jeda 60 detik tidak membanjiri email", async () => {
  await authService.register(payload);
  const result = await authService.register(payload);
  assert.equal(result.sent, false);
  assert.equal(sentMails.length, 1);
});

test("resend untuk email tidak dikenal / sudah terverifikasi tidak mengirim email dan tidak membocorkan status", async () => {
  const unknown = await authService.resendEmailOtp("tidakada@mail.com");
  assert.equal(unknown.sent, false);
  await authService.register(payload);
  await authService.verifyEmailOtp({ email: "budi@mail.com", otp: lastCode() });
  const verified = await authService.resendEmailOtp("budi@mail.com");
  assert.equal(verified.sent, false);
  assert.equal(sentMails.length, 1);
});

test("gagal kirim email mengembalikan 502 dan tidak menghabiskan jeda kirim ulang", async () => {
  mailShouldFail = true;
  await rejectsWith(authService.register(payload), { statusCode: 502 });
  assert.equal(otps.size, 0);
  mailShouldFail = false;
  const result = await authService.register(payload);
  assert.equal(result.sent, true);
  assert.equal(profiles.size, 1);
});
