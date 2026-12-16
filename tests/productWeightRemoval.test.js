/** Phase 3 — berat dihapus dari API produk; deskripsi lama tidak boleh tertimpa. */
process.env.NODE_ENV = "test";
process.env.SUPABASE_URL = "http://fake.supabase.local";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test";
process.env.SUPABASE_ANON_KEY = "anon-test";

const test = require("node:test");
const assert = require("node:assert/strict");
const { validationResult } = require("express-validator");
const productRepository = require("../src/repositories/productRepository");
const reviewRepository = require("../src/repositories/reviewRepository");
const productService = require("../src/services/productService");
const { productValidator } = require("../src/validators/productValidator");
const shipping = require("../src/services/shippingService");

const body = {
  namaProduk: "Kaos Polos",
  categoryId: "22222222-2222-4222-8222-222222222222",
  harga: 100000,
  genders: ["uniseks"],
};
const row = { id: "p1", nama_produk: "Kaos Polos", harga: 100000, deskripsi: "Teks lama", genders: ["uniseks"] };

test("validator menerima produk tanpa berat dan tanpa deskripsi", async () => {
  const req = { body: { ...body } };
  for (const rule of productValidator) await rule.run(req);
  assert.deepEqual(validationResult(req).array(), []);
});

test("update tidak menulis berat/deskripsi, walau klien lama masih mengirim berat", async (t) => {
  let written;
  t.mock.method(productRepository, "findById", async () => row);
  t.mock.method(productRepository, "getSoldCounts", async () => ({}));
  t.mock.method(reviewRepository, "getAverageRatings", async () => ({}));
  t.mock.method(productRepository, "updateById", async (_id, fields) => {
    written = fields;
    return row;
  });
  const response = await productService.updateProduct("p1", { ...body, berat: 500 });
  assert.ok(!("berat" in written));
  assert.ok(!("deskripsi" in written));
  assert.ok(!("berat" in response));
  assert.equal(response.deskripsi, "Teks lama");
});

test("ongkir tetap memakai asumsi 200 g per item", () => {
  assert.equal(shipping.DEFAULT_ITEM_WEIGHT_GRAM, 200);
  assert.equal(shipping.calculateShippingCost(5 * 200), 15000);
  assert.equal(shipping.calculateShippingCost(6 * 200), 20000);
});
