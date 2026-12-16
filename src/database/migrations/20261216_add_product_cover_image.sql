-- =====================================================================
-- Migration (Phase 2): Cover Produk dipisah dari Galeri Produk
-- Jalankan lewat Supabase SQL Editor. Aman dijalankan berkali-kali
-- (if not exists / create or replace) dan TIDAK mengubah data yang ada:
-- semua baris lama otomatis is_cover = false (produk lama tetap tampil lewat
-- fallback di backend/frontend; fallback TIDAK ditulis ke database).
--
-- Tiga peran foto pada product_images:
--   * Cover Produk  : is_cover = true. Wajib foto per warna (warna terisi). Maks. 1 per produk.
--   * Foto per Warna: warna terisi, is_cover = false (boleh dijadikan cover).
--   * Galeri Produk : warna kosong/null. TIDAK PERNAH boleh menjadi cover.
--
-- Jaminan di level database:
--   1. CHECK  product_images_cover_requires_color : is_cover hanya boleh true bila warna terisi
--      (berlaku juga untuk UPDATE yang mengosongkan warna pada baris cover).
--   2. UNIQUE INDEX idx_product_images_single_cover : satu cover aktif per produk.
--   3. Fungsi set_product_cover_image : ganti cover secara ATOMIK (satu transaksi).
--
-- Kode error fungsi (dipetakan backend ke HTTP status):
--   CV001 COVER_IMAGE_NOT_FOUND  foto tidak ada / bukan milik produk ini  -> 404
--   CV002 COVER_GALLERY_ONLY     foto galeri umum (tanpa warna)            -> 400
--   CV003 COVER_PRODUCT_NOT_FOUND produk tidak ada                         -> 404
-- =====================================================================

alter table product_images
  add column if not exists is_cover boolean not null default false;

comment on column product_images.is_cover is 'true = Cover Produk (maks. 1 per produk, hanya foto per warna). Galeri umum tidak pernah cover.';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'product_images_cover_requires_color' and conrelid = 'public.product_images'::regclass
  ) then
    alter table product_images
      add constraint product_images_cover_requires_color
      check (is_cover = false or (warna is not null and btrim(warna) <> ''));
  end if;
end $$;

create unique index if not exists idx_product_images_single_cover
  on product_images (product_id)
  where is_cover = true;

create or replace function public.set_product_cover_image(p_product_id uuid, p_image_id uuid)
returns void
language plpgsql
set search_path = public
as $$
declare
  v_warna text;
begin
  if not exists (select 1 from products where id = p_product_id) then
    raise exception 'COVER_PRODUCT_NOT_FOUND' using errcode = 'CV003';
  end if;

  -- Serialkan perubahan cover pada produk yang sama (urutan kunci tetap = tanpa deadlock).
  perform 1 from product_images where product_id = p_product_id order by id for update;

  select warna into v_warna
  from product_images
  where id = p_image_id and product_id = p_product_id;

  if not found then
    raise exception 'COVER_IMAGE_NOT_FOUND' using errcode = 'CV001';
  end if;

  if v_warna is null or btrim(v_warna) = '' then
    raise exception 'COVER_GALLERY_ONLY' using errcode = 'CV002';
  end if;

  -- Dua statement dalam SATU transaksi fungsi: kalau salah satu gagal, keduanya dibatalkan,
  -- jadi tidak pernah ada kondisi "tanpa cover" atau "dua cover" yang terlihat dari luar.
  update product_images set is_cover = false where product_id = p_product_id and is_cover and id <> p_image_id;
  update product_images set is_cover = true where id = p_image_id and not is_cover;
end;
$$;

-- Hanya backend (service role) yang boleh memanggil (sama pola dengan reorder_product_images).
revoke all on function public.set_product_cover_image(uuid, uuid) from public, anon, authenticated;
grant execute on function public.set_product_cover_image(uuid, uuid) to service_role;
