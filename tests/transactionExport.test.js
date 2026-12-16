/**
 * PHASE 1 — Sinkronisasi ekspor Laporan Transaksi: Export Excel, CSV semua hasil filter, dan
 * CSV terpilih harus memakai 16 kolom & pemetaan yang sama.
 *
 * Tes ini menjalankan service/repository yang SESUNGGUHNYA; hanya klien Supabase yang diganti
 * dengan fake in-memory (mendukung gte/lt/in/eq/or/order/range) yang juga merekam filter yang
 * dipakai, supaya cakupan transaksi Excel vs CSV bisa dibandingkan.
 */
process.env.SUPABASE_URL = "http://localhost:54321";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test";
process.env.SUPABASE_ANON_KEY = "test";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { Writable } = require("node:stream");
const ExcelJS = require("exceljs");

// ---------------------------------------------------------------------------
// Fake Supabase (diinjeksi sebelum modul repository dimuat)
// ---------------------------------------------------------------------------
const db = { orders: [], calls: [] };

function makeBuilder(table) {
  const filters = [];
  const orders = [];
  let rangeArg = null;
  const rec = { table, filters, orders, range: null };
  const builder = {
    select() { return builder; },
    gte(c, v) { filters.push({ op: "gte", c, v }); return builder; },
    lt(c, v) { filters.push({ op: "lt", c, v }); return builder; },
    in(c, v) { filters.push({ op: "in", c, v }); return builder; },
    eq(c, v) { filters.push({ op: "eq", c, v }); return builder; },
    or(v) { filters.push({ op: "or", v }); return builder; },
    ilike() { return builder; },
    limit() { return builder; },
    order(c, o) { orders.push({ c, asc: o?.ascending !== false }); return builder; },
    range(a, b) { rangeArg = [a, b]; rec.range = rangeArg; return builder; },
    then(resolve, reject) {
      db.calls.push(rec);
      if (table !== "orders") return Promise.resolve({ data: [], error: null }).then(resolve, reject);
      let rows = db.orders.slice();
      for (const f of filters) {
        if (f.op === "gte") rows = rows.filter((r) => r[f.c] >= f.v);
        if (f.op === "lt") rows = rows.filter((r) => r[f.c] < f.v);
        if (f.op === "in") rows = rows.filter((r) => f.v.includes(r[f.c]));
        if (f.op === "eq") rows = rows.filter((r) => r[f.c] === f.v);
      }
      for (const o of [...orders].reverse()) {
        rows.sort((x, y) => (x[o.c] < y[o.c] ? -1 : x[o.c] > y[o.c] ? 1 : 0) * (o.asc ? 1 : -1));
      }
      const count = rows.length;
      if (rangeArg) rows = rows.slice(rangeArg[0], rangeArg[1] + 1);
      return Promise.resolve({ data: rows, error: null, count }).then(resolve, reject);
    },
  };
  return builder;
}

const supabasePath = path.resolve(__dirname, "../src/config/supabase.js");
require.cache[supabasePath] = {
  id: supabasePath,
  filename: supabasePath,
  loaded: true,
  exports: { supabase: { from: (t) => makeBuilder(t) }, supabaseAuth: {} },
};

const service = require("../src/services/transactionReportService");
const repo = require("../src/repositories/transactionReportRepository");
const { EXPORT_HEADERS, EXPORT_COLUMNS, mapOrderToExportRows, formatExportDate } = require("../src/utils/transactionExport");
const { csvLine, csvPreamble, BOM } = require("../src/utils/csv");

// ---------------------------------------------------------------------------
// Data uji
// ---------------------------------------------------------------------------
const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";
const U3 = "33333333-3333-4333-8333-333333333333";
const U4 = "44444444-4444-4444-8444-444444444444";

function order(id, createdAt, status, extra = {}) {
  return {
    id,
    created_at: createdAt,
    status,
    total_price: 300000,
    shipping_cost: 20000,
    grand_total: 320000,
    users: { nama_lengkap: "Budi Santoso", email: "budi@example.com", no_hp: "081234567890" },
    payments: [{ payment_type: "bank_transfer", transaction_status: "settlement" }],
    order_items: [
      { product_name: "Kaos Polos", variant_warna: "Hitam", variant_ukuran: "L", quantity: 2, price: 100000 },
      { product_name: "Topi Rajut", variant_warna: "Biru", variant_ukuran: "All", quantity: 1, price: 100000 },
    ],
    ...extra,
  };
}

function seed() {
  db.orders = [
    order(U1, "2026-12-16T10:30:00+00:00", "selesai"),
    order(U2, "2026-12-16T18:00:00+00:00", "dikirim", {
      users: { nama_lengkap: "Siti Nurhaliza – Ñandú", email: "siti@example.com", no_hp: "+6281999" },
      order_items: [{ product_name: "=HYPERLINK(\"http://evil\")", variant_warna: "Putih", variant_ukuran: "M", quantity: 3, price: 50000 }],
      total_price: 150000,
      grand_total: 170000,
      payments: [{ payment_type: "gopay", transaction_status: "capture" }],
    }),
    order(U3, "2026-12-10 09:00:00", "menunggu_pembayaran", { payments: [{ payment_type: null, transaction_status: "pending" }] }),
    order(U4, "2026-11-05T01:00:00Z", "sudah_dibayar", {
      users: { nama_lengkap: 'Andi "Si Kembar", Jr.', email: null, no_hp: null },
      payments: [],
      order_items: [{ product_name: "Jaket\nParka", variant_warna: null, variant_ukuran: null, quantity: 1, price: 250000 }],
      total_price: 250000,
      grand_total: 270000,
    }),
  ];
  db.calls.length = 0;
}

// ---------------------------------------------------------------------------
// Helper: tangkap output CSV & Excel
// ---------------------------------------------------------------------------
function collector() {
  const chunks = [];
  return { chunks, write: (c) => chunks.push(c), text: () => chunks.join("") };
}

/** Parser CSV RFC 4180 minimal (CRLF, kutip ganda, "" ter-escape). Mengabaikan BOM & baris `sep=,`. */
function parseCsv(text) {
  assert.ok(text.startsWith(BOM), "CSV harus diawali BOM UTF-8");
  text = text.slice(1);
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\r" && text[i + 1] === "\n") { row.push(field); rows.push(row); row = []; field = ""; i += 1; }
    else field += ch;
  }
  assert.equal(quoted, false, "kutip tidak tertutup");
  assert.equal(rows[0].join(""), "sep=", "baris pertama = petunjuk pemisah");
  return rows.slice(1);
}

async function csvFor(args) {
  const prepared = await service.prepareCsvExport(args);
  const out = collector();
  await prepared.writeTo(out);
  return { text: out.text(), rows: parseCsv(out.text()), total: prepared.total };
}

async function excelFor(filters) {
  const buffers = [];
  const sink = new Writable({ write(chunk, _e, cb) { buffers.push(chunk); cb(); } });
  await service.exportToExcel(sink, filters);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.concat(buffers));
  const ws = wb.getWorksheet("Laporan Transaksi");
  const rows = [];
  ws.eachRow((r) => rows.push(r.values.slice(1)));
  return rows; // baris 0 = header; di akhir ada baris kosong + 3 baris ringkasan
}

/** Buang baris kosong + ringkasan Excel ("Total ...") → hanya header + baris data. */
function excelDataRows(rows) {
  const out = [];
  for (const r of rows) {
    if (typeof r[0] === "string" && r[0].startsWith("Total ")) break;
    if (r.every((v) => v === undefined || v === null || v === "")) break;
    out.push(r);
  }
  return out;
}

const norm = (v) => (v === undefined || v === null ? "" : String(v));

// ---------------------------------------------------------------------------
// Tes
// ---------------------------------------------------------------------------
test("16 kolom dengan urutan yang ditentukan", () => {
  assert.deepEqual(EXPORT_HEADERS, [
    "Order ID", "Tanggal", "Nama Customer", "Email", "Nomor HP", "Produk", "Warna", "Ukuran",
    "Jumlah", "Harga", "Subtotal", "Ongkos Kirim", "Diskon", "Grand Total", "Metode Pembayaran", "Status Pembayaran",
  ]);
  assert.equal(EXPORT_COLUMNS.length, 16);
  assert.equal(service.CSV_HEADERS, EXPORT_HEADERS);
});

test("satu order item = satu baris; info order/customer diulang; angka & label benar", () => {
  seed();
  const rows = mapOrderToExportRows(db.orders[0]);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], {
    orderId: U1, tanggal: "16/12/2026", namaCustomer: "Budi Santoso", email: "budi@example.com", noHp: "081234567890",
    produk: "Kaos Polos", warna: "Hitam", ukuran: "L", jumlah: 2, harga: 100000, subtotal: 200000,
    ongkir: 20000, diskon: 0, grandTotal: 320000, metodePembayaran: "Transfer Bank (Virtual Account)", statusPembayaran: "Pembayaran Berhasil",
  });
  assert.equal(rows[1].produk, "Topi Rajut");
  assert.equal(rows[1].subtotal, 100000);
  for (const k of ["orderId", "tanggal", "namaCustomer", "email", "noHp", "ongkir", "grandTotal", "metodePembayaran", "statusPembayaran"]) {
    assert.equal(rows[1][k], rows[0][k], `${k} harus diulang`);
  }
});

test("order tanpa item tetap satu baris; data kosong -> '-'", () => {
  const rows = mapOrderToExportRows({ id: "x", created_at: "2026-01-02T00:00:00Z", order_items: [], users: null, payments: null, shipping_cost: 0, grand_total: 0 });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].produk, "-");
  assert.equal(rows[0].email, "-");
  assert.equal(rows[0].metodePembayaran, "-");
});

test("format tanggal: DD/MM/YYYY, zona waktu eksplisit, tanpa pergeseran tak sengaja", () => {
  assert.equal(formatExportDate("2026-12-16T10:30:00+00:00"), "16/12/2026");
  assert.equal(formatExportDate("2026-12-16T16:59:59Z"), "16/12/2026"); // 23:59:59 WIB
  assert.equal(formatExportDate("2026-12-16T17:00:00Z"), "17/12/2026"); // 00:00 WIB
  assert.equal(formatExportDate("2026-12-16 18:00:00"), "17/12/2026"); // tanpa zona = UTC
  assert.equal(formatExportDate("2026-01-05T01:00:00Z"), "05/01/2026"); // nol di depan
  assert.equal(formatExportDate("bukan tanggal"), "");
  assert.equal(formatExportDate(null), "");
});

test("format tanggal tidak bergantung TZ proses (subprocess TZ=America/Los_Angeles & Asia/Tokyo)", () => {
  const { execFileSync } = require("node:child_process");
  const script = `process.stdout.write(require(${JSON.stringify(path.resolve(__dirname, "../src/utils/transactionExport.js"))}).formatExportDate("2026-12-16T18:00:00"))`;
  for (const tz of ["America/Los_Angeles", "Asia/Tokyo", "UTC"]) {
    const out = execFileSync(process.execPath, ["-e", script], { env: { ...process.env, TZ: tz } }).toString();
    assert.equal(out, "17/12/2026", `TZ=${tz}`);
  }
});

test("CSV: BOM, sep=, CRLF, 16 field per baris, header sama dengan Excel", async () => {
  seed();
  const { text, rows } = await csvFor({ mode: "filtered", filters: {} });
  assert.ok(text.startsWith(`${BOM}sep=,\r\n`));
  assert.ok(!/[^\r]\n/.test(text), "tidak boleh ada LF tanpa CR");
  assert.deepEqual(rows[0], EXPORT_HEADERS);
  rows.forEach((r, i) => assert.equal(r.length, 16, `baris ${i} harus 16 kolom`));
  assert.equal(text.split("\r\n")[1], EXPORT_HEADERS.map((h) => `"${h}"`).join(","));
});

/** Baris Excel -> baris CSV yang diharapkan (escaping/sanitasi CSV yang sama, lalu di-parse balik). */
function expectedCsvRow(excelRow) {
  const parsed = parseCsv(`${BOM}sep=,\r\n${csvLine(excelRow.map((v) => (v === undefined ? null : v)))}`);
  return parsed[0];
}
const rowKey = (r) => JSON.stringify(r);

test("Excel == CSV semua hasil filter: isi sel per sel, untuk filter ekuivalen (tanggal + paid)", async () => {
  seed();
  const range = { filterType: "range", startDate: "2026-11-01", endDate: "2026-12-31" };
  const csv = await csvFor({ mode: "filtered", filters: range });
  const xl = excelDataRows(await excelFor(range));

  assert.deepEqual(xl[0], EXPORT_HEADERS);
  assert.deepEqual(csv.rows[0], EXPORT_HEADERS);
  // 3 order paid (U1:2 item, U2:1, U4:1) = 4 baris data; U3 (menunggu pembayaran) tidak ikut di keduanya.
  assert.equal(xl.length - 1, 4);
  assert.equal(csv.rows.length - 1, 4);
  assert.equal(csv.total, 3);
  // Urutan beda (Excel: tanggal naik, CSV: urutan tabel) -> bandingkan sebagai himpunan.
  const expected = xl.slice(1).map((r) => rowKey(expectedCsvRow(r))).sort();
  const actual = csv.rows.slice(1).map(rowKey).sort();
  assert.deepEqual(actual, expected);
  assert.ok(!csv.rows.some((r) => r[0] === U3));
});

test("Excel == CSV terpilih untuk order yang sama", async () => {
  seed();
  const sel = await csvFor({ mode: "selected", ids: [U1, U2, U4] });
  const xl = excelDataRows(await excelFor({ filterType: "range", startDate: "2026-11-01", endDate: "2026-12-31" }));
  const expected = xl.slice(1).map((r) => rowKey(expectedCsvRow(r))).sort();
  assert.deepEqual(sel.rows.slice(1).map(rowKey).sort(), expected);
  assert.deepEqual(sel.rows[0], EXPORT_HEADERS);
});

test("CSV terpilih hanya memuat ID terpilih (dan mengabaikan duplikat)", async () => {
  seed();
  const sel = await csvFor({ mode: "selected", ids: [U2, U2, U1] });
  const ids = new Set(sel.rows.slice(1).map((r) => r[0]));
  assert.deepEqual([...ids].sort(), [U1, U2].sort());
  assert.equal(sel.total, 2);
  assert.equal(sel.rows.length - 1, 3); // U1: 2 item + U2: 1 item
  const inCall = db.calls.find((c) => c.filters.some((f) => f.op === "in" && f.c === "id"));
  assert.deepEqual(inCall.filters.find((f) => f.op === "in").v, [U2, U1]);
  // transaksi non-paid yang dipilih eksplisit tetap diekspor (pilihan admin), dengan pemetaan yang sama
  const pending = await csvFor({ mode: "selected", ids: [U3] });
  assert.equal(pending.rows[1][0], U3);
  assert.equal(pending.rows[1][15], "Menunggu Pembayaran");
  assert.equal(pending.rows[1][14], "-");
  await assert.rejects(() => service.prepareCsvExport({ mode: "selected", ids: ["99999999-9999-4999-8999-999999999999"] }), /tidak ditemukan/);
});

test("CSV semua hasil filter menghormati filter aktif (tanggal & kelompok status)", async () => {
  seed();
  const dec = await csvFor({ mode: "filtered", filters: { filterType: "range", startDate: "2026-12-01", endDate: "2026-12-31" } });
  assert.deepEqual([...new Set(dec.rows.slice(1).map((r) => r[0]))].sort(), [U1, U2].sort());
  const all = await csvFor({ mode: "filtered", filters: { filterType: "range", startDate: "2026-12-01", endDate: "2026-12-31", statusGroup: "all" } });
  assert.deepEqual([...new Set(all.rows.slice(1).map((r) => r[0]))].sort(), [U1, U2, U3].sort());
  await assert.rejects(() => service.prepareCsvExport({ mode: "filtered", filters: { filterType: "range", startDate: "2020-01-01", endDate: "2020-01-02" } }), /Tidak ada transaksi/);
});

test("cakupan transaksi: findPaidOrdersBatch (Excel) & findOrdersBatch/countOrders (CSV) memakai filter yang sama", async () => {
  seed();
  const filters = { filterType: "specific_month", month: "12", year: "2026" };
  db.calls.length = 0;
  await repo.findPaidOrdersBatch(filters, 1, 200);
  const excelCall = db.calls.find((c) => c.table === "orders");
  db.calls.length = 0;
  await repo.findOrdersBatch(filters, await repo.resolveSearch(undefined), 1, 500);
  const csvCall = db.calls.find((c) => c.table === "orders");
  const sig = (c) => JSON.stringify(c.filters.map((f) => [f.op, f.c, f.v]).sort());
  assert.equal(sig(excelCall), sig(csvCall));
  assert.ok(excelCall.filters.some((f) => f.op === "in" && f.c === "status"));
  // Excel: urutan stabil (created_at naik, lalu id)
  assert.deepEqual(excelCall.orders, [{ c: "created_at", asc: true }, { c: "id", asc: true }]);
});

test("pagination batch Excel/CSV tidak menghilangkan atau menggandakan baris (> 1 batch)", async () => {
  seed();
  const base = db.orders[0];
  db.orders = Array.from({ length: 450 }, (_, i) =>
    ({ ...base, id: `aaaaaaaa-0000-4000-8000-${String(i).padStart(12, "0")}`, created_at: "2026-12-16T10:30:00Z", order_items: [base.order_items[0]] }));
  const range = { filterType: "range", startDate: "2026-12-16", endDate: "2026-12-16" };
  const xl = excelDataRows(await excelFor(range));
  assert.equal(xl.length - 1, 450);
  assert.equal(new Set(xl.slice(1).map((r) => r[0])).size, 450);
  const csv = await csvFor({ mode: "filtered", filters: range });
  assert.equal(csv.rows.length - 1, 450);
  assert.equal(new Set(csv.rows.slice(1).map((r) => r[0])).size, 450);
});

test("CSV: escaping, karakter Indonesia/Unicode, baris baru, formula injection", async () => {
  seed();
  const { text, rows } = await csvFor({ mode: "selected", ids: [U2, U4] });
  const byId = (id) => rows.slice(1).filter((r) => r[0] === id);
  const u2 = byId(U2)[0];
  const u4 = byId(U4)[0];
  assert.equal(u2[2], "Siti Nurhaliza – Ñandú"); // karakter non-ASCII utuh
  assert.equal(u2[5], `'=HYPERLINK("http://evil")`); // formula dinetralkan, kutip ganda ter-escape
  assert.equal(u2[4], "'+6281999"); // awalan "+" dinetralkan
  assert.equal(u4[2], 'Andi "Si Kembar", Jr.'); // kutip & koma tidak memecah kolom
  assert.equal(u4[5], "Jaket Parka"); // LF di dalam field -> spasi (satu item tetap satu baris)
  assert.equal(u4[3], "-"); // placeholder kosong tidak diberi awalan "'"
  assert.equal(u4[6], "-");
  assert.ok(text.includes('"=HYPERLINK') === false, "tidak boleh ada field yang diawali '=' mentah");
  for (const r of rows) for (const v of r) assert.ok(!/^[=+@]/.test(v) && !/^-./.test(v), `field berbahaya: ${v}`);
  // angka ditulis polos (bukan teks) supaya Excel membacanya sebagai angka
  assert.match(text, /,3,50000,150000,20000,0,170000,/);
});

test("tanggal di CSV memakai DD/MM/YYYY tanpa jam & 16 field per baris pada semua baris", async () => {
  seed();
  const { rows } = await csvFor({ mode: "filtered", filters: { statusGroup: "all" } });
  for (const r of rows.slice(1)) {
    assert.equal(r.length, 16);
    assert.match(r[1], /^\d{2}\/\d{2}\/\d{4}$/);
    assert.ok(r[1].length <= 10, "teks tanggal pendek -> tidak memicu ######");
  }
  assert.equal(rows.slice(1).find((r) => r[0] === U2)[1], "17/12/2026"); // 18:00 UTC = 01:00 WIB
});
