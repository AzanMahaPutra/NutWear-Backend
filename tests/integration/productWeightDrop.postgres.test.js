/**
 * Tes migrasi Phase 3 pada PostgreSQL sungguhan. Dilewati bila TEST_DATABASE_URL tidak diset.
 * Pakai database sekali-pakai: tabel public.products di-DROP.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const DB = process.env.TEST_DATABASE_URL;
const skip = !DB && "TEST_DATABASE_URL tidak diset";
const MIGRATION = path.join(__dirname, "..", "..", "src", "database", "migrations", "20261217_drop_product_weight.sql");
const args = [DB, "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1"];
const sql = (text) => execFileSync("psql", args, { input: text, encoding: "utf8", stdio: "pipe" }).trim();
const migrate = () => execFileSync("psql", [...args, "-f", MIGRATION], { stdio: "pipe" });
const hasColumn = () => sql("select count(*) from information_schema.columns where table_name='products' and column_name='berat'");

test("drop berat: gagal aman bila ada view, lalu sukses, data lain utuh, aman diulang", { skip }, () => {
  sql(`drop table if exists public.products cascade;
    create table public.products (id int primary key, nama_produk text, deskripsi text, berat integer not null default 0);
    insert into public.products values (1, 'Kaos', 'Teks lama', 500);
    create view v_berat as select id, berat from public.products;`);
  assert.throws(migrate);
  assert.equal(hasColumn(), "1");
  sql("drop view v_berat;");
  migrate();
  migrate();
  assert.equal(hasColumn(), "0");
  assert.equal(sql("select id||'|'||nama_produk||'|'||deskripsi from public.products"), "1|Kaos|Teks lama");
});
