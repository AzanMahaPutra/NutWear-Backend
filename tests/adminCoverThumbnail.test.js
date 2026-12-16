/**
 * Phase 2.1 — thumbnail produk di halaman admin mengikuti Cover Produk (is_cover), bukan foto galeri pertama.
 * Mencakup: Inventory (detail produk + daftar per varian), query yang meminta is_cover, dan aturan urutan
 * pada fungsi SQL inventory_products (sama dengan pickCoverImage).
 */
process.env.NODE_ENV = "test";
process.env.SUPABASE_URL = "http://fake.supabase.local";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test";
process.env.SUPABASE_ANON_KEY = "anon-test";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const PID = "aaaaaaaa-0000-4000-8000-000000000001";
// Foto galeri umum = sort_order 0 (dulu terpilih sebagai thumbnail); cover eksplisit = foto warna ke-3.
const IMAGES = [
  { id: "i1", image_url: "gallery-first.jpg", sort_order: 0, warna: null, is_cover: false },
  { id: "i2", image_url: "red.jpg", sort_order: 1, warna: "Red", is_cover: false },
  { id: "i3", image_url: "blue.jpg", sort_order: 2, warna: "Blue", is_cover: false },
  { id: "i4", image_url: "green-cover.jpg", sort_order: 3, warna: "Green", is_cover: true },
];
const requested = [];
const realFetch = global.fetch;
global.fetch = async (input) => {
  const url = new URL(typeof input === "string" ? input : input.url);
  requested.push(url);
  const json = (body, extra = {}) =>
    new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json", ...extra } });
  if (url.pathname.endsWith("/stock_settings")) return json({ minimum_stock: 5 });
  if (url.pathname.endsWith("/products")) {
    return json({
      id: PID, nama_produk: "Kaos", slug: "kaos", is_active: true, product_images: IMAGES,
      product_variants: [{ id: "v1", ukuran: "M", warna: "Yellow", sku: "K-Y-M", stok: 3 }],
    });
  }
  if (url.pathname.endsWith("/product_variants")) {
    return json(
      [
        { id: "v1", ukuran: "M", warna: "Blue", sku: "K-B-M", stok: 9, product_id: PID, products: { id: PID, nama_produk: "Kaos", slug: "kaos", is_active: true, product_images: IMAGES } },
        { id: "v2", ukuran: "M", warna: "Yellow", sku: "K-Y-M", stok: 9, product_id: PID, products: { id: PID, nama_produk: "Kaos", slug: "kaos", is_active: true, product_images: IMAGES } },
      ],
      { "Content-Range": "0-1/2" }
    );
  }
  return json([]);
};
test.after(() => { global.fetch = realFetch; });

const stockService = require("../src/services/stockService");

test("detail Inventory: imageUrl = Cover Produk, bukan foto galeri pertama", async () => {
  const detail = await stockService.getInventoryProductDetail(PID);
  assert.equal(detail.imageUrl, "green-cover.jpg");
  const req = requested.find((u) => u.pathname.endsWith("/products"));
  assert.match(req.searchParams.get("select"), /is_cover/, "query harus meminta is_cover");
});

test("daftar Inventory per varian: foto warna varian tetap dipakai; tanpa kecocokan -> Cover Produk", async () => {
  const { items } = await stockService.getInventory({ page: 1, pageSize: 20 });
  assert.equal(items.find((i) => i.warna === "Blue").imageUrl, "blue.jpg");
  assert.equal(items.find((i) => i.warna === "Yellow").imageUrl, "green-cover.jpg");
});

test("produk lama tanpa cover eksplisit: foto warna pertama, bukan foto galeri; tanpa foto -> null", async () => {
  const { pickCoverImage } = require("../src/utils/productCover");
  const legacy = IMAGES.map((i) => ({ ...i, is_cover: false }));
  assert.equal(pickCoverImage(legacy).image_url, "red.jpg");
  assert.equal(pickCoverImage([]), null);
});

test("SQL inventory_products (Phase 2.1): urutan thumbnail = is_cover, foto warna, sort_order, id", () => {
  const sql = fs.readFileSync(path.join(__dirname, "../src/database/migrations/20261219_inventory_products_cover_image.sql"), "utf8");
  const sub = sql.slice(sql.indexOf("(select i.image_url"), sql.indexOf("limit 1)"));
  const order = sub.slice(sub.indexOf("order by"));
  const iCover = order.indexOf("i.is_cover");
  const iColor = order.indexOf("(i.warna is not null and btrim(i.warna) <> '') desc", order.indexOf("desc,") + 1);
  const iSort = order.indexOf("i.sort_order");
  assert.ok(iCover >= 0 && iCover < iColor && iColor < iSort, "is_cover dulu, lalu foto warna, lalu sort_order");
  assert.match(sql, /create or replace function public\.inventory_products\(/);
  assert.match(sql, /grant execute on function public\.inventory_products/);
});

test("query admin (order, review, inventory) meminta is_cover", () => {
  const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
  assert.match(read("src/repositories/orderRepository.js"), /product_images \( id, image_url, sort_order, warna, is_cover \)/);
  assert.match(read("src/repositories/reviewRepository.js"), /product_images \( id, image_url, sort_order, warna, is_cover \)/);
  assert.match(read("src/repositories/stockRepository.js"), /product_images \( id, image_url, warna, sort_order, is_cover \)/);
});
