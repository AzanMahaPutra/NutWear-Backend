-- =====================================================================
-- Migration: Reorder atomik galeri produk (drag & drop di Card Form Admin)
-- Jalankan lewat Supabase SQL Editor. Aman dijalankan berkali-kali
-- (create or replace) dan TIDAK mengubah struktur tabel / data yang ada.
--
-- reorder_product_images(p_product_id, p_ids)
--   p_ids = SEMUA id foto GALERI UMUM produk itu (product_images.warna kosong)
--           dalam urutan akhir; sort_order = posisi array (0, 1, 2, ...).
--   Foto utama per warna (warna terisi) TIDAK disentuh sama sekali.
--
-- Satu transaksi: kalau ada error tidak pernah tersisa urutan setengah jadi.
-- Baris galeri produk dikunci (for update) supaya dua reorder bersamaan
-- diserialkan, bukan saling menimpa. Tidak ada upload ulang / perubahan
-- image_url / image_path: hanya kolom sort_order.
--
-- Kode error (dipetakan backend ke HTTP status):
--   RB001 REORDER_EMPTY       daftar kosong / null                    -> 400
--   RB002 REORDER_DUPLICATE   ada id ganda                            -> 400
--   RB003 REORDER_UNKNOWN_ID  id bukan foto galeri produk ini (mis.   -> 409
--                             baru dihapus admin lain / foto warna /
--                             milik produk lain)
--   RB004 REORDER_STALE       daftar tidak lengkap (ada foto galeri   -> 409
--                             baru di server)
-- =====================================================================

create or replace function public.reorder_product_images(p_product_id uuid, p_ids uuid[])
returns void
language plpgsql
set search_path = public
as $$
declare
  v_count int := coalesce(array_length(p_ids, 1), 0);
begin
  if v_count = 0 then
    raise exception 'REORDER_EMPTY' using errcode = 'RB001';
  end if;

  if (select count(distinct x) from unnest(p_ids) as x) <> v_count then
    raise exception 'REORDER_DUPLICATE' using errcode = 'RB002';
  end if;

  -- Serialkan reorder pada produk yang sama (urutan kunci tetap = tanpa deadlock).
  perform 1 from product_images where product_id = p_product_id order by id for update;

  if exists (
    select 1 from unnest(p_ids) as x
    where not exists (
      select 1 from product_images i
      where i.id = x and i.product_id = p_product_id and (i.warna is null or i.warna = '')
    )
  ) then
    raise exception 'REORDER_UNKNOWN_ID' using errcode = 'RB003';
  end if;

  if exists (
    select 1 from product_images i
    where i.product_id = p_product_id and (i.warna is null or i.warna = '') and i.id <> all (p_ids)
  ) then
    raise exception 'REORDER_STALE' using errcode = 'RB004';
  end if;

  update product_images i
  set sort_order = o.ord - 1
  from unnest(p_ids) with ordinality as o(id, ord)
  where i.id = o.id and i.product_id = p_product_id;
end;
$$;

-- Hanya backend (service role) yang boleh memanggil; tanpa ini role anon /
-- authenticated Supabase bisa mengubah urutan foto lewat PostgREST tanpa login admin.
revoke all on function public.reorder_product_images(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.reorder_product_images(uuid, uuid[]) to service_role;
