/**
 * Tes INTEGRASI fungsi Postgres reorder_product_images pada PostgreSQL sungguhan.
 * Dilewati otomatis bila TEST_DATABASE_URL tidak diset (tidak ikut `npm test`).
 *
 * Jalankan (butuh `psql` dan database KOSONG/sekali-pakai — tabel product_images & products di-DROP!):
 *   TEST_DATABASE_URL="host=/tmp port=5544 user=postgres dbname=nw" \
 *     node --test tests/integration/productImageReorder.postgres.test.js
 * Database harus punya role anon, authenticated, service_role (ada di Supabase; buat manual di Postgres biasa).
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const DB = process.env.TEST_DATABASE_URL;
const skip = !DB && "TEST_DATABASE_URL tidak diset";
const MIGRATION = path.join(__dirname, "..", "..", "src", "database", "migrations", "20261112_add_product_image_reorder_function.sql");

const sql = (text) => execFileSync("psql", [DB, "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1"], { input: text, encoding: "utf8" }).trim();
const tryReorder = (pid, ids) => {
  try {
    sql(`select reorder_product_images('${pid}', array[${ids.map((i) => `'${i}'`).join(",")}]::uuid[])`);
    return null;
  } catch (e) {
    return String(e.stderr || e.message);
  }
};
const P1 = "00000000-0000-4000-8000-0000000000a1";
const P2 = "00000000-0000-4000-8000-0000000000a2";
const G = (n) => `10000000-0000-4000-8000-00000000000${n}`;
const C = "10000000-0000-4000-8000-0000000000c1";
const X = "20000000-0000-4000-8000-000000000001";
const galleryOrder = () => sql(`select string_agg(right(id::text,1), ',' order by sort_order) from product_images where product_id='${P1}' and warna is null`);

test.before(() => {
  if (skip) return;
  sql(`
    create extension if not exists "uuid-ossp";
    drop table if exists product_images; drop table if exists products;
    create table products (id uuid primary key);
    create table product_images (id uuid primary key default uuid_generate_v4(), product_id uuid not null references products(id) on delete cascade,
      image_url text not null, image_path text, sort_order integer not null default 0, warna varchar(50));
    insert into products values ('${P1}'), ('${P2}');
    insert into product_images (id, product_id, image_url, image_path, sort_order, warna) values
      ('${G(1)}','${P1}','u1','p1',0,null), ('${G(2)}','${P1}','u2','p2',1,null), ('${G(3)}','${P1}','u3','p3',2,null),
      ('${C}','${P1}','uc','pc',0,'65 BLUE'), ('${X}','${P2}','x1','px1',0,null);
  `);
  execFileSync("psql", [DB, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-f", MIGRATION]);
});

test("reorder valid: sort_order = posisi array, foto warna & produk lain tidak berubah, url/path utuh", { skip }, () => {
  assert.equal(tryReorder(P1, [G(3), G(1), G(2)]), null);
  assert.equal(galleryOrder(), "3,1,2");
  assert.equal(sql(`select sort_order from product_images where id='${C}'`), "0");
  assert.equal(sql(`select sort_order from product_images where id='${X}'`), "0");
  assert.equal(sql(`select string_agg(image_url||'/'||image_path, ',' order by id) from product_images where product_id='${P1}'`), "u1/p1,u2/p2,u3/p3,uc/pc");
});

test("fungsi idempoten (migrasi bisa dijalankan ulang) dan reorder berulang konsisten", { skip }, () => {
  execFileSync("psql", [DB, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-f", MIGRATION]);
  assert.equal(tryReorder(P1, [G(2), G(3), G(1)]), null);
  assert.equal(galleryOrder(), "2,3,1");
});

test("input tidak valid ditolak dan TIDAK mengubah data", { skip }, () => {
  const before = galleryOrder();
  assert.match(tryReorder(P1, []), /REORDER_EMPTY/);
  assert.match(tryReorder(P1, [G(1), G(1), G(2)]), /REORDER_DUPLICATE/);
  assert.match(tryReorder(P1, [G(1), G(2), G(3), C]), /REORDER_UNKNOWN_ID/); // foto warna
  assert.match(tryReorder(P1, [G(1), G(2), X]), /REORDER_UNKNOWN_ID/); // milik produk lain
  assert.match(tryReorder(P1, [G(1), G(2)]), /REORDER_STALE/); // daftar tidak lengkap
  assert.equal(galleryOrder(), before);
});

test("role anon tidak boleh memanggil fungsi", { skip }, () => {
  const err = (() => {
    try { sql(`set role anon; select reorder_product_images('${P1}', array['${G(1)}']::uuid[]);`); return null; } catch (e) { return String(e.stderr || e.message); }
  })();
  assert.match(err, /permission denied/);
});
