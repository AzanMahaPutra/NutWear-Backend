/**
 * Urutan galeri produk (drag & drop di Card Form Admin).
 * - toResponse: foto galeri didahulukan dari foto warna saat sort_order sama (aturan "cover").
 * - productRepository.reorderGalleryImages: argumen RPC + pemetaan kode error -> HTTP status.
 * - productService.reorderProductImages: mengembalikan images terurut, 404 produk tak ada.
 * - Validator PATCH /products/:id/images/reorder (400 sebelum menyentuh database).
 * SQL fungsi Postgres diuji terpisah: tests/integration/productImageReorder.postgres.test.js.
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
const I = (n) => `40000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const fake = createFakeBackend({ tokens: { "admin-token": { id: ADMIN.id, email: ADMIN.email } }, users: [ADMIN] });
const rpcCalls = [];
let rpcResponse = { status: 200, body: null };
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === "string" ? input : input.url);
  if (url.pathname === "/rest/v1/rpc/reorder_product_images") {
    rpcCalls.push(JSON.parse(init.body));
    return new Response(JSON.stringify(rpcResponse.body), { status: rpcResponse.status, headers: { "Content-Type": "application/json" } });
  }
  return fake.fakeFetch(input, init);
};
test.after(() => { globalThis.fetch = realFetch; });

const productRepository = require("../src/repositories/productRepository");
const productService = require("../src/services/productService");
const app = require("../src/app");

const img = (id, sort_order, warna = null) => ({ id, image_url: `u${id}`, sort_order, warna, product_image_pairs: [] });
const baseProduct = (imgs) => ({ id: P, nama_produk: "Kaos", product_images: imgs, product_variants: [], product_features: [] });

test("toResponse: sort_order sama -> foto galeri didahulukan dari foto warna (cover mengikuti galeri)", () => {
  const out = productService.toResponse(baseProduct([img("c", 0, "65 BLUE"), img("g2", 1), img("g1", 0)]));
  assert.deepEqual(out.images.map((i) => i.id), ["g1", "c", "g2"]);
  assert.equal(out.images[0].warna, null);
});

test("toResponse: sort_order tetap menang atas tie-break", () => {
  const out = productService.toResponse(baseProduct([img("g", 5), img("c", 0, "RED")]));
  assert.deepEqual(out.images.map((i) => i.id), ["c", "g"]);
});

test("reorderGalleryImages: mengirim p_product_id + p_ids ke RPC", async () => {
  rpcCalls.length = 0;
  rpcResponse = { status: 200, body: null };
  assert.equal(await productRepository.reorderGalleryImages(P, [I(3), I(1), I(2)]), true);
  assert.deepEqual(rpcCalls, [{ p_product_id: P, p_ids: [I(3), I(1), I(2)] }]);
});

for (const [name, message, status] of [
  ["REORDER_EMPTY", "REORDER_EMPTY", 400],
  ["REORDER_DUPLICATE", "REORDER_DUPLICATE", 400],
  ["REORDER_UNKNOWN_ID", "REORDER_UNKNOWN_ID", 409],
  ["REORDER_STALE", "REORDER_STALE", 409],
  ["error lain", "boom", 500],
]) {
  test(`reorderGalleryImages: ${name} -> HTTP ${status}`, async () => {
    rpcResponse = { status: 400, body: { code: "RB001", message, details: null, hint: null } };
    await assert.rejects(() => productRepository.reorderGalleryImages(P, [I(1)]), (e) => e.statusCode === status);
  });
}

test("reorderProductImages: kembalikan seluruh images terurut setelah reorder", async () => {
  const origFind = productRepository.findById;
  const origReorder = productRepository.reorderGalleryImages;
  let order = [I(1), I(2), I(3)];
  const rows = () => order.map((id, idx) => img(id, idx)).concat([img(I(9), 0, "65 BLUE")]);
  productRepository.findById = async (id) => (id === P ? baseProduct(rows()) : null);
  productRepository.reorderGalleryImages = async (pid, ids) => { assert.equal(pid, P); order = ids; return true; };
  try {
    const images = await productService.reorderProductImages(P, [I(3), I(1), I(2)]);
    assert.deepEqual(images.filter((i) => !i.warna).map((i) => i.id), [I(3), I(1), I(2)]);
    assert.equal(images[0].id, I(3), "cover = foto galeri pertama, bukan foto warna");
    assert.equal(images.length, 4, "tidak ada foto hilang/duplikat");
    await assert.rejects(() => productService.reorderProductImages(I(77), [I(1)]), (e) => e.statusCode === 404);
  } finally {
    productRepository.findById = origFind;
    productRepository.reorderGalleryImages = origReorder;
  }
});

test("PATCH /products/:id/images/reorder: validasi body & otorisasi", async () => {
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const call = (body, token = "admin-token", id = P) =>
    realFetch(`${base}/products/${id}/images/reorder`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
  try {
    rpcCalls.length = 0;
    assert.equal((await call({ orderedIds: [I(1)] }, null)).status, 401);
    assert.equal((await call({})).status, 422);
    assert.equal((await call({ orderedIds: [] })).status, 422);
    assert.equal((await call({ orderedIds: ["bukan-uuid"] })).status, 422);
    assert.equal((await call({ orderedIds: [I(1), I(1)] })).status, 422);
    assert.equal((await call({ orderedIds: [I(1)] }, "admin-token", "bukan-uuid")).status, 422);
    assert.equal(rpcCalls.length, 0, "validasi gagal tidak boleh menyentuh database");
  } finally {
    await new Promise((r) => server.close(r));
  }
});
