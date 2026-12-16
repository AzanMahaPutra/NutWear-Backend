/**
 * Phase 2 — satu aturan pemilihan foto cover produk (backend).
 *
 * Input: baris product_images mentah (`id, image_url, sort_order, warna, is_cover`).
 * Urutan prioritas:
 *   1. Foto per warna yang DIPILIH admin (is_cover = true, warna terisi).
 *   2. Foto per warna lain (deterministik: sort_order, lalu id).
 *   3. Foto galeri pertama (sort_order, lalu id) — hanya fallback tampilan sementara.
 * Fallback TIDAK pernah ditulis ke database dan tidak pernah diberi label cover.
 */
const hasColor = (img) => Boolean(img && typeof img.warna === "string" && img.warna.trim() !== "");

function byDisplayOrder(a, b) {
  const bySort = (a.sort_order ?? 0) - (b.sort_order ?? 0);
  if (bySort !== 0) return bySort;
  return String(a.id ?? "").localeCompare(String(b.id ?? ""));
}

function pickCoverImage(images) {
  const list = Array.isArray(images) ? images.filter(Boolean) : [];
  if (list.length === 0) return null;
  const explicit = list.find((img) => img.is_cover === true && hasColor(img));
  if (explicit) return explicit;
  const sorted = [...list].sort(byDisplayOrder);
  return sorted.find(hasColor) ?? sorted[0];
}

module.exports = { pickCoverImage, hasColor };
