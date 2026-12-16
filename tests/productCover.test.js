/**
 * Phase 2 — Cover Produk dipisah dari Galeri.
 * Unit: aturan pilihan cover (pickCoverImage), isCover di respons, validasi service, pemetaan error RPC,
 * route PATCH /products/:id/images/:imageId/cover. SQL (constraint/index/fungsi atomik) diuji pada
 * PostgreSQL sungguhan di tests/integration/productCover.postgres.test.js.
 */
process.env.NODE_ENV = "test";
process.env.SUPABASE_URL = "http://fake.supabase.local";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test";
process.env.SUPABASE_ANON_KEY = "anon-test";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { createFakeBackend } = require("./fakePostgrest");

const ADMIN = { id: "00000000-0000-4000-8000-000000000001", email: "admin@nutwear.id", nama_lengkap: "Admin", role: "admin", status: "aktif" };
const P = "30000000-0000-4000-8000-0000000000aa";
const Q = "30000000-0000-4000-8000-0000000000bb";
const I = (n) => `40000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const fake = createFakeBackend({ tokens: { "admin-token": { id: ADMIN.id, email: ADMIN.email } }, users: [ADMIN] });
const rpcCalls = [];
let rpcResponse = { status: 200, body: null };
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === "string" ? input : input.url);
  if (url.pathname === "/rest/v1/rpc/set_product_cover_image") {
    rpcCalls.push(JSON.parse(init.body));
    return new Response(JSON.stringify(rpcResponse.body), { status: rpcResponse.status, headers: { "Content-Type": "application/json" } });
  }
  return fake.fakeFetch(input, init);
};
test.after(() => { globalThis.fetch = realFetch; });

const productRepository = require("../src/repositories/productRepository");
const productService = require("../src/services/productService");
const { pickCoverImage } = require("../src/utils/productCover");
const app = require("../src/app");

const img = (id, sort_order, warna = null, is_cover = false, extra = {}) => ({ id, image_url: `u${id}`, sort_order, warna, is_cover, product_image_pairs: [], ...extra });
const product = (imgs) => ({ id: P, nama_produk: "Kaos", product_images: imgs, product_variants: [], product_features: [] });

test("pickCoverImage: cover eksplisit menang atas galeri & warna lain", () => {
  const out = pickCoverImage([img("g", 0), img("c1", 0, "RED"), img("c2", 5, "BLUE", true)]);
  assert.equal(out.id, "c2");
});

test("pickCoverImage (produk lama tanpa cover): foto warna dahulu, deterministik (sort_order lalu id)", () => {
  const imgs = [img("g", 0), img("b", 2, "BLUE"), img("a", 2, "RED"), img("z", 1, "GREEN")];
  assert.equal(pickCoverImage(imgs).id, "z");
  assert.equal(pickCoverImage([...imgs].reverse()).id, "z", "urutan input tidak memengaruhi hasil");
  assert.equal(pickCoverImage([img("b", 2, "BLUE"), img("a", 2, "RED")]).id, "a", "tie sort_order -> id");
});

test("pickCoverImage: tanpa foto warna -> foto galeri pertama (fallback tampilan); kosong -> null", () => {
  assert.equal(pickCoverImage([img("g2", 3), img("g1", 1)]).id, "g1");
  assert.equal(pickCoverImage([]), null);
  assert.equal(pickCoverImage(undefined), null);
});

test("pickCoverImage: is_cover pada baris galeri (data tidak valid) diabaikan — galeri tidak pernah cover eksplisit", () => {
  const out = pickCoverImage([img("g", 0, null, true), img("c", 4, "RED")]);
  assert.equal(out.id, "c");
});

test("toResponse: isCover ada di setiap foto; hanya foto warna yang bisa true; produk lama = semua false", () => {
  const out = productService.toResponse(product([img("g", 0, null, true), img("c", 1, "RED", true), img("d", 2, "BLUE")]));
  assert.deepEqual(out.images.map((i) => [i.id, i.isCover]), [["g", false], ["c", true], ["d", false]]);
  const legacy = productService.toResponse(product([{ id: "x", image_url: "u", sort_order: 0, warna: null, product_image_pairs: [] }]));
  assert.equal(legacy.images[0].isCover, false);
});

for (const [code, message, status] of [
  ["CV003", "COVER_PRODUCT_NOT_FOUND", 404],
  ["CV001", "COVER_IMAGE_NOT_FOUND", 404],
  ["CV002", "COVER_GALLERY_ONLY", 400],
  ["XX000", "boom", 500],
]) {
  test(`setCoverImage: RPC ${message} -> HTTP ${status}`, async () => {
    rpcResponse = { status: 400, body: { code, message, details: null, hint: null } };
    await assert.rejects(() => productRepository.setCoverImage(P, I(1)), (e) => e.statusCode === status);
  });
}

test("setCoverImage: mengirim p_product_id + p_image_id ke RPC", async () => {
  rpcCalls.length = 0;
  rpcResponse = { status: 200, body: null };
  assert.equal(await productRepository.setCoverImage(P, I(1)), true);
  assert.deepEqual(rpcCalls, [{ p_product_id: P, p_image_id: I(1) }]);
});

function stubRepo(rows, imageRows) {
  const orig = { findById: productRepository.findById, findImageById: productRepository.findImageById, setCoverImage: productRepository.setCoverImage };
  const state = { rows, calls: [] };
  productRepository.findById = async (id) => (id === P ? product(state.rows) : null);
  productRepository.findImageById = async (id) => imageRows[id] ?? null;
  productRepository.setCoverImage = async (pid, iid) => {
    state.calls.push([pid, iid]);
    state.rows = state.rows.map((r) => ({ ...r, is_cover: r.id === iid }));
    return true;
  };
  return { state, restore: () => Object.assign(productRepository, orig) };
}

test("setProductCoverImage: validasi urutan (produk, foto, kepemilikan, jenis) & tidak menyentuh RPC bila gagal", async () => {
  const rows = [img(I(1), 0), img(I(2), 1, "RED"), img(I(3), 2, "BLUE")];
  const byId = Object.fromEntries(rows.map((r) => [r.id, { ...r, product_id: P }]));
  byId[I(9)] = { ...img(I(9), 0, "RED"), product_id: Q };
  const stub = stubRepo(rows, byId);
  try {
    await assert.rejects(() => productService.setProductCoverImage(Q, I(2)), (e) => e.statusCode === 404 && /Produk/.test(e.message));
    await assert.rejects(() => productService.setProductCoverImage(P, I(77)), (e) => e.statusCode === 404);
    await assert.rejects(() => productService.setProductCoverImage(P, I(9)), (e) => e.statusCode === 404 && /pada produk ini/.test(e.message));
    await assert.rejects(() => productService.setProductCoverImage(P, I(1)), (e) => e.statusCode === 400 && /galeri/.test(e.message));
    assert.deepEqual(stub.state.calls, []);
  } finally { stub.restore(); }
});

test("setProductCoverImage: sukses mengembalikan images terbaru; cover baru menggantikan yang lama; galeri tidak berubah", async () => {
  const rows = [img(I(1), 0), img(I(2), 1, "RED", true), img(I(3), 2, "BLUE")];
  const byId = Object.fromEntries(rows.map((r) => [r.id, { ...r, product_id: P }]));
  const stub = stubRepo(rows, byId);
  try {
    const images = await productService.setProductCoverImage(P, I(3));
    assert.deepEqual(images.map((i) => [i.id, i.isCover]), [[I(1), false], [I(2), false], [I(3), true]]);
    assert.equal(images.filter((i) => i.isCover).length, 1);
    assert.equal(images.length, 3, "tidak ada foto hilang/duplikat");
  } finally { stub.restore(); }
});

test("PATCH /products/:id/images/:imageId/cover: otorisasi, validasi, sukses, dan error dari service", async () => {
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const call = (token = "admin-token", id = P, imageId = I(2)) =>
    realFetch(`${base}/products/${id}/images/${imageId}/cover`, { method: "PATCH", headers: token ? { Authorization: `Bearer ${token}` } : {} });

  const rows = [img(I(1), 0), img(I(2), 1, "RED")];
  const byId = Object.fromEntries(rows.map((r) => [r.id, { ...r, product_id: P }]));
  const stub = stubRepo(rows, byId);
  try {
    assert.equal((await call(null)).status, 401);
    assert.equal((await call("admin-token", "bukan-uuid")).status, 422);
    assert.equal((await call("admin-token", P, "bukan-uuid")).status, 422);
    assert.equal(stub.state.calls.length, 0);

    const gallery = await call("admin-token", P, I(1));
    assert.equal(gallery.status, 400);

    const ok = await call();
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.deepEqual(body.data.map((i) => [i.id, i.isCover]), [[I(1), false], [I(2), true]]);
    assert.deepEqual(stub.state.calls, [[P, I(2)]]);
  } finally {
    stub.restore();
    await new Promise((r) => server.close(r));
  }
});
