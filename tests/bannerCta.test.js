/** Phase 4 — toggle CTA banner: validator, mapping, update parsial. */
process.env.NODE_ENV = "test";
process.env.SUPABASE_URL = "http://fake.supabase.local";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test";
process.env.SUPABASE_ANON_KEY = "anon-test";

const test = require("node:test");
const assert = require("node:assert/strict");
const { validationResult } = require("express-validator");
const repo = require("../src/repositories/bannerRepository");
const storage = require("../src/storage/supabaseStorage");
const service = require("../src/services/bannerService");
const { bannerCreateValidator, bannerUpdateValidator } = require("../src/validators/bannerValidator");

const base = { titleText: "Promo", priceNormal: "1000", pricePromo: "1000" };
const invalid = async (rules, body) => {
  const req = { body: { ...body } };
  for (const rule of rules) await rule.run(req);
  return validationResult(req).array().map((e) => e.path).sort();
};
const stored = { id: "b1", cta_enabled: true, cta_text: "Beli", cta_link: "/produk" };

test("validator: ON (atau tanpa flag) mewajibkan teks & link", async () => {
  for (const flag of [{}, { ctaEnabled: "true" }, { ctaEnabled: true }]) {
    assert.deepEqual(await invalid(bannerCreateValidator, { ...base, ...flag }), ["ctaLink", "ctaText"]);
  }
});

test("validator: OFF menerima kosong / tidak dikirim, menolak tipe salah", async () => {
  for (const extra of [{}, { ctaText: "", ctaLink: "  " }]) {
    assert.deepEqual(await invalid(bannerCreateValidator, { ...base, ctaEnabled: "false", ...extra }), []);
    assert.deepEqual(await invalid(bannerUpdateValidator, { ctaEnabled: "false", ...extra }), []);
  }
  assert.deepEqual(await invalid(bannerCreateValidator, { ...base, ctaEnabled: false, ctaText: 5 }), ["ctaText"]);
  for (const bad of ["ya", "0", "", null]) {
    assert.deepEqual(await invalid(bannerUpdateValidator, { ctaEnabled: bad }), ["ctaEnabled"]);
  }
});

function setup(t, existing = stored) {
  const written = [];
  t.mock.method(repo, "findById", async () => existing);
  t.mock.method(repo, "updateById", async (_id, fields) => (written.push(fields), { ...existing, ...fields }));
  t.mock.method(repo, "create", async (fields) => (written.push(fields), fields));
  t.mock.method(repo, "getNextSortOrder", async () => 0);
  t.mock.method(storage, "uploadImage", async () => ({ publicUrl: "u", path: "p" }));
  return written;
}

test('"false" dari multipart disimpan sebagai boolean false; teks lama tetap ada', async (t) => {
  const written = setup(t);
  const res = await service.updateBanner("b1", { ctaEnabled: "false" });
  assert.deepEqual(written[0], { cta_enabled: false });
  assert.equal(res.ctaEnabled, false);
  assert.equal(res.cta.text, "Beli");
});

test("create OFF tanpa teks/link menyimpan string kosong", async (t) => {
  const written = setup(t);
  const res = await service.createBanner({ ...base, ctaEnabled: "false" }, { backgroundImage: [{}] });
  assert.equal(written[0].cta_enabled, false);
  assert.equal(written[0].cta_text, "");
  assert.equal(written[0].cta_link, "");
  assert.equal(res.ctaEnabled, false);
});

test("update parsial tidak mereset flag; banner lama tanpa kolom dianggap ON", async (t) => {
  const written = setup(t, { ...stored, cta_enabled: false });
  const res = await service.updateBanner("b1", { isActive: false });
  assert.ok(!("cta_enabled" in written[0]));
  assert.equal(res.ctaEnabled, false);
  t.mock.method(repo, "findById", async () => ({ id: "old" }));
  assert.equal((await service.getBannerById("old")).ctaEnabled, true);
});

test("mengaktifkan CTA tanpa teks/link tersimpan ditolak", async (t) => {
  const written = setup(t, { id: "b1", cta_enabled: false, cta_text: "", cta_link: "" });
  await assert.rejects(service.updateBanner("b1", { ctaEnabled: "true" }), { statusCode: 400 });
  assert.equal(written.length, 0);
  await service.updateBanner("b1", { ctaEnabled: "true", ctaText: "Beli", ctaLink: "/produk" });
  assert.equal(written[0].cta_enabled, true);
});
