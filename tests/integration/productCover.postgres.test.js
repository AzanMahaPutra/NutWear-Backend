/**
 * Tes INTEGRASI Phase 2 — kolom is_cover, constraint, index unik, dan fungsi set_product_cover_image
 * pada PostgreSQL sungguhan. Dilewati otomatis bila TEST_DATABASE_URL tidak diset (tidak ikut `npm test`).
 *
 * Jalankan (butuh `psql`; database KOSONG/sekali-pakai — tabel product_images & products di-DROP!):
 *   TEST_DATABASE_URL="host=/tmp/pgsock port=5544 user=postgres dbname=nw" \
 *     node --test tests/integration/productCover.postgres.test.js
 * Database harus punya role anon, authenticated, service_role (ada di Supabase; buat manual di Postgres biasa).
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { execFileSync, spawn } = require("node:child_process");

const DB = process.env.TEST_DATABASE_URL;
const skip = !DB && "TEST_DATABASE_URL tidak diset";
const MIGRATION = path.join(__dirname, "..", "..", "src", "database", "migrations", "20261216_add_product_cover_image.sql");

const psqlArgs = [DB, "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1"];
const sql = (text) => execFileSync("psql", psqlArgs, { input: text, encoding: "utf8" }).trim();
const attempt = (text) => {
  try {
    sql(text);
    return null;
  } catch (e) {
    return String(e.stderr || e.message);
  }
};
const runAsync = (text) =>
  new Promise((resolve) => {
    const p = spawn("psql", psqlArgs);
    let err = "";
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => resolve(code === 0 ? null : err));
    p.stdin.end(text);
  });

const P1 = "00000000-0000-4000-8000-0000000000a1";
const P2 = "00000000-0000-4000-8000-0000000000a2";
const G1 = "10000000-0000-4000-8000-000000000001"; // galeri P1
const G2 = "10000000-0000-4000-8000-000000000002"; // galeri P1 (eksternal, image_path null)
const BLUE = "10000000-0000-4000-8000-0000000000c1"; // warna P1
const RED = "10000000-0000-4000-8000-0000000000c2"; // warna P1
const X = "20000000-0000-4000-8000-0000000000c1"; // warna P2
const setCover = (p, i) => attempt(`select set_product_cover_image('${p}','${i}')`);
const covers = (p = P1) => sql(`select coalesce(string_agg(right(id::text,2), ',' order by id), '-') from product_images where product_id='${p}' and is_cover`);

test.before(() => {
  if (skip) return;
  // Struktur SEBELUM Phase 2 (tanpa is_cover) supaya migrasi diuji terhadap data lama.
  sql(`
    create extension if not exists "uuid-ossp";
    drop table if exists product_images; drop table if exists products;
    create table products (id uuid primary key);
    create table product_images (id uuid primary key default uuid_generate_v4(), product_id uuid not null references products(id) on delete cascade,
      image_url text not null, image_path text, sort_order integer not null default 0, warna varchar(50));
    insert into products values ('${P1}'), ('${P2}');
    insert into product_images (id, product_id, image_url, image_path, sort_order, warna) values
      ('${G1}','${P1}','g1','pg1',0,null), ('${G2}','${P1}','https://cdn.example.com/ext.jpg',null,1,null),
      ('${BLUE}','${P1}','blue','pb',0,'65 BLUE'), ('${RED}','${P1}','red','pr',0,'RED'), ('${X}','${P2}','x','px',0,'BLACK');
  `);
  execFileSync("psql", [DB, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-f", MIGRATION]);
});

test("migrasi: data lama tetap utuh, semua is_cover = false (tidak ada cover otomatis)", { skip }, () => {
  assert.equal(sql("select count(*) from product_images"), "5");
  assert.equal(sql("select count(*) from product_images where is_cover"), "0");
  assert.equal(sql("select is_nullable||'/'||column_default from information_schema.columns where table_name='product_images' and column_name='is_cover'"), "NO/false");
});

test("migrasi idempoten (aman dijalankan ulang)", { skip }, () => {
  execFileSync("psql", [DB, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-f", MIGRATION]);
  assert.equal(sql("select count(*) from pg_constraint where conname='product_images_cover_requires_color'"), "1");
  assert.equal(sql("select count(*) from pg_indexes where indexname='idx_product_images_single_cover'"), "1");
});

test("foto per warna bisa dijadikan cover", { skip }, () => {
  assert.equal(setCover(P1, BLUE), null);
  assert.equal(covers(), "c1");
});

test("memilih cover lain menggantikan yang lama (tetap tepat satu)", { skip }, () => {
  assert.equal(setCover(P1, RED), null);
  assert.equal(covers(), "c2");
  assert.equal(setCover(P1, RED), null, "memilih cover yang sama = no-op");
  assert.equal(covers(), "c2");
});

test("foto galeri (lokal maupun eksternal) ditolak CV002 dan cover lama TIDAK berubah", { skip }, () => {
  for (const id of [G1, G2]) {
    const err = setCover(P1, id);
    assert.match(err, /COVER_GALLERY_ONLY|CV002/);
    assert.equal(covers(), "c2");
  }
});

test("foto milik produk lain / id tak dikenal -> CV001; produk tak dikenal -> CV003", { skip }, () => {
  assert.match(setCover(P1, X), /COVER_IMAGE_NOT_FOUND|CV001/);
  assert.match(setCover(P1, "99999999-9999-4999-8999-999999999999"), /CV001|COVER_IMAGE_NOT_FOUND/);
  assert.match(setCover("99999999-9999-4999-8999-999999999999", BLUE), /CV003|COVER_PRODUCT_NOT_FOUND/);
  assert.equal(covers(), "c2");
  assert.equal(covers(P2), "-");
});

test("database menolak cover tidak valid walau dilewatkan (UPDATE langsung)", { skip }, () => {
  assert.match(attempt(`update product_images set is_cover = true where id='${G1}'`), /product_images_cover_requires_color/);
  assert.match(attempt(`update product_images set is_cover = true where id='${G2}'`), /product_images_cover_requires_color/);
  assert.match(attempt(`insert into product_images (product_id,image_url,is_cover) values ('${P1}','x',true)`), /product_images_cover_requires_color/);
  assert.match(attempt(`update product_images set warna = null where id='${RED}'`), /product_images_cover_requires_color/, "cover tidak boleh jadi tanpa warna");
  assert.match(attempt(`update product_images set warna = '  ' where id='${RED}'`), /product_images_cover_requires_color/);
});

test("index unik: dua cover pada satu produk ditolak", { skip }, () => {
  assert.match(attempt(`update product_images set is_cover = true where id='${BLUE}'`), /idx_product_images_single_cover/);
  assert.equal(covers(), "c2");
  assert.equal(setCover(P2, X), null, "produk lain punya cover sendiri");
  assert.equal(covers(P2), "c1");
});

test("atomik: kegagalan di tengah fungsi tidak meninggalkan produk tanpa cover (rollback)", { skip }, () => {
  // Paksa kegagalan pada statement kedua dengan trigger yang menolak is_cover=true untuk BLUE.
  sql(`
    create or replace function _block_blue() returns trigger language plpgsql as $$ begin
      if new.id = '${BLUE}' and new.is_cover then raise exception 'BLOCKED'; end if; return new; end $$;
    create trigger _t_block before update on product_images for each row execute function _block_blue();
  `);
  try {
    assert.match(setCover(P1, BLUE), /BLOCKED/);
    assert.equal(covers(), "c2", "cover lama harus tetap aktif karena seluruh fungsi di-rollback");
  } finally {
    sql(`drop trigger _t_block on product_images; drop function _block_blue();`);
  }
});

test("konkurensi: banyak pemilihan cover bersamaan selalu menyisakan tepat satu cover", { skip }, async () => {
  const jobs = [];
  for (let i = 0; i < 8; i += 1) jobs.push(runAsync(`select set_product_cover_image('${P1}','${i % 2 ? BLUE : RED}')`));
  const results = await Promise.all(jobs);
  assert.deepEqual(results.filter(Boolean), [], "tidak ada error unik/deadlock");
  assert.match(covers(), /^c[12]$/);
});

test("menghapus foto cover tidak meninggalkan metadata cover; produk lain tidak terpengaruh", { skip }, () => {
  const current = sql(`select id from product_images where product_id='${P1}' and is_cover`);
  sql(`delete from product_images where id='${current}'`);
  assert.equal(covers(), "-");
  assert.equal(covers(P2), "c1");
  assert.equal(setCover(P1, current === BLUE ? RED : BLUE), null, "cover baru bisa dipilih setelah yang lama dihapus");
});

test("hak eksekusi: hanya service_role (anon/authenticated ditolak)", { skip }, () => {
  assert.equal(sql("select has_function_privilege('service_role','set_product_cover_image(uuid,uuid)','execute')"), "t");
  assert.equal(sql("select has_function_privilege('anon','set_product_cover_image(uuid,uuid)','execute')"), "f");
  assert.equal(sql("select has_function_privilege('authenticated','set_product_cover_image(uuid,uuid)','execute')"), "f");
});
