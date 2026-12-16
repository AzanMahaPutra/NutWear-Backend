const { PAYMENT_STATUS_LABEL, PAYMENT_TYPE_LABEL } = require("../constants/paymentLabels");

/**
 * PHASE 1 — Satu-satunya sumber struktur & pemetaan data untuk SEMUA ekspor Laporan Transaksi:
 *   1. Export Excel
 *   2. Ekspor CSV semua hasil filter
 *   3. Ekspor CSV terpilih
 *
 * Ketiganya memakai EXPORT_COLUMNS (16 kolom, urutan tetap) dan mapOrderToExportRows()
 * (satu baris per order item). TIDAK BOLEH ada logika bisnis terpisah untuk CSV dan Excel —
 * ubah di sini, ketiganya ikut berubah.
 */

/** Zona waktu tampilan tanggal ekspor — eksplisit agar hasil tidak bergantung zona waktu server. */
const EXPORT_TIME_ZONE = "Asia/Jakarta";

/** 16 kolom, urutan tetap. `width` hanya dipakai Excel (CSV tidak punya lebar kolom). */
const EXPORT_COLUMNS = [
  { header: "Order ID", key: "orderId", width: 24 },
  { header: "Tanggal", key: "tanggal", width: 14 },
  { header: "Nama Customer", key: "namaCustomer", width: 22 },
  { header: "Email", key: "email", width: 26 },
  { header: "Nomor HP", key: "noHp", width: 16 },
  { header: "Produk", key: "produk", width: 28 },
  { header: "Warna", key: "warna", width: 12 },
  { header: "Ukuran", key: "ukuran", width: 10 },
  { header: "Jumlah", key: "jumlah", width: 10 },
  { header: "Harga", key: "harga", width: 14 },
  { header: "Subtotal", key: "subtotal", width: 14 },
  { header: "Ongkos Kirim", key: "ongkir", width: 14 },
  { header: "Diskon", key: "diskon", width: 12 },
  { header: "Grand Total", key: "grandTotal", width: 16 },
  { header: "Metode Pembayaran", key: "metodePembayaran", width: 22 },
  { header: "Status Pembayaran", key: "statusPembayaran", width: 20 },
];

const EXPORT_HEADERS = EXPORT_COLUMNS.map((c) => c.header);

/** `created_at` bertipe `timestamp` (tanpa zona) dari Postgres = waktu UTC; pastikan terbaca sebagai UTC. */
function toUtcDate(value) {
  if (!value) return null;
  const text = String(value);
  const hasZone = /(Z|[+-]\d{2}(:?\d{2})?)$/.test(text);
  const date = new Date(hasZone ? text : `${text.replace(" ", "T")}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

const dateFormatter = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: EXPORT_TIME_ZONE,
});

/**
 * Tanggal ekspor: "DD/MM/YYYY" (mis. "16/12/2026"), hari & bulan selalu 2 digit, tahun 4 digit,
 * tanpa jam (jam membuat teks terlalu lebar dan Excel menampilkan "######" pada kolom default).
 * Dihitung eksplisit di EXPORT_TIME_ZONE dari instan UTC yang benar (toUtcDate), jadi tidak
 * bergeser walau server berjalan di zona waktu lain. Locale "en-GB" dipilih karena urutannya
 * pasti DD/MM/YYYY di semua versi ICU (tidak bergantung data locale "id-ID" server).
 */
function formatExportDate(value) {
  const date = toUtcDate(value);
  if (!date) return "";
  return dateFormatter.format(date);
}

function firstPayment(order) {
  return Array.isArray(order.payments) ? order.payments[0] : order.payments;
}

/**
 * Satu order -> array baris (satu per order item), bentuk objek ber-key EXPORT_COLUMNS.
 * Data order/customer/pembayaran diulang di tiap baris. Order tanpa item tetap menghasilkan
 * satu baris (item kosong) supaya transaksinya tidak hilang dari laporan.
 *
 * Diskon: skema database belum punya kolom diskon/voucher (lihat catatan di HANDOFF.md), jadi
 * tetap 0 — perilaku Excel yang sudah ada dipertahankan.
 */
function mapOrderToExportRows(order) {
  const items = Array.isArray(order.order_items) && order.order_items.length > 0 ? order.order_items : [null];
  const payment = firstPayment(order);
  const paymentType = payment?.payment_type ? (PAYMENT_TYPE_LABEL[payment.payment_type] ?? payment.payment_type) : "-";
  const paymentStatus = payment?.transaction_status
    ? (PAYMENT_STATUS_LABEL[payment.transaction_status] ?? payment.transaction_status)
    : "-";

  return items.map((item) => ({
    orderId: order.id,
    tanggal: formatExportDate(order.created_at),
    namaCustomer: order.users?.nama_lengkap ?? "-",
    email: order.users?.email ?? "-",
    noHp: order.users?.no_hp ?? "-",
    produk: item?.product_name ?? item?.product_variants?.products?.nama_produk ?? "-",
    warna: item?.variant_warna ?? item?.product_variants?.warna ?? "-",
    ukuran: item?.variant_ukuran ?? item?.product_variants?.ukuran ?? "-",
    jumlah: item?.quantity ?? 0,
    harga: item?.price ?? 0,
    subtotal: item ? (item.price ?? 0) * (item.quantity ?? 0) : 0,
    ongkir: order.shipping_cost ?? 0,
    diskon: 0,
    grandTotal: order.grand_total ?? 0,
    metodePembayaran: paymentType,
    statusPembayaran: paymentStatus,
  }));
}

/** Objek baris -> array nilai berurutan sesuai EXPORT_COLUMNS (untuk CSV). */
function exportRowToValues(row) {
  return EXPORT_COLUMNS.map((c) => row[c.key]);
}

module.exports = {
  EXPORT_TIME_ZONE,
  EXPORT_COLUMNS,
  EXPORT_HEADERS,
  toUtcDate,
  formatExportDate,
  mapOrderToExportRows,
  exportRowToValues,
};
