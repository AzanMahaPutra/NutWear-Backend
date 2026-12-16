/** Migrasi Phase 4. Dilewati tanpa TEST_DATABASE_URL. Database sekali-pakai: public.banners di-DROP. */
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const DB = process.env.TEST_DATABASE_URL;
const skip = !DB && "TEST_DATABASE_URL tidak diset";
const MIGRATION = path.join(__dirname, "..", "..", "src", "database", "migrations", "20261218_add_banner_cta_enabled.sql");
const args = [DB, "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1"];
const sql = (text) => execFileSync("psql", args, { input: text, encoding: "utf8", stdio: "pipe" }).trim();
const migrate = () => execFileSync("psql", [...args, "-f", MIGRATION], { stdio: "pipe" });

test("cta_enabled: banner lama TRUE, NOT NULL, aman diulang tanpa mereset", { skip }, () => {
  sql(`drop table if exists public.banners cascade;
    create table public.banners (id int primary key);
    insert into public.banners values (1);`);
  migrate();
  assert.equal(sql("select cta_enabled from public.banners"), "t");
  sql("update public.banners set cta_enabled = false;");
  migrate();
  assert.equal(sql("select cta_enabled from public.banners"), "f");
  assert.throws(() => sql("update public.banners set cta_enabled = null;"));
});
