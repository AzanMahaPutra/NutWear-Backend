-- =====================================================================
-- Phase 2.1 — Inventory Stock: thumbnail produk mengikuti Cover Produk (is_cover).
-- Sebelumnya fungsi ini mengambil foto pertama berdasarkan sort_order (bukan cover pilihan admin).
-- Hanya mengganti FUNGSI (signature & kolom hasil sama); tidak mengubah tabel/data. Aman diulang.
-- Jalankan lewat Supabase SQL Editor setelah 20261216_add_product_cover_image.sql.
-- =====================================================================

create or replace function public.inventory_products(
  p_search  text,
  p_status  text,
  p_minimum integer,
  p_limit   integer,
  p_offset  integer
)
returns table (
  product_id     uuid,
  nama_produk    text,
  slug           text,
  image_url      text,
  total_variants bigint,
  total_stok     bigint,
  aman_count     bigint,
  menipis_count  bigint,
  habis_count    bigint,
  total_count    bigint
)
language sql
stable
security definer
set search_path = public
as $$
  with agg as (
    select
      p.id,
      p.nama_produk::text as nama_produk,
      p.slug::text        as slug,
      count(v.id)                                              as total_variants,
      coalesce(sum(v.stok), 0)                                 as total_stok,
      count(*) filter (where v.stok > p_minimum)               as aman_count,
      count(*) filter (where v.stok > 0 and v.stok <= p_minimum) as menipis_count,
      count(*) filter (where v.stok <= 0)                      as habis_count
    from products p
    join product_variants v on v.product_id = p.id
    where p.is_active = true
      and (
        p_search is null
        or p.nama_produk ilike '%' || p_search || '%'
        or exists (
          select 1 from product_variants s
          where s.product_id = p.id and s.sku ilike '%' || p_search || '%'
        )
      )
    group by p.id, p.nama_produk, p.slug
  ),
  filtered as (
    select * from agg a
    where p_status is null
       or (p_status = 'menipis' and a.menipis_count > 0)
       or (p_status = 'habis'   and a.habis_count > 0)
       or (p_status = 'aman'    and a.aman_count = a.total_variants)
  )
  select
    f.id,
    f.nama_produk,
    f.slug,
    -- Phase 2.1 — thumbnail = Cover Produk (aturan SAMA dengan utils/productCover.js pickCoverImage):
    --   1. is_cover (hanya foto per warna)  2. foto per warna lain  3. foto galeri pertama; sort_order, lalu id.
    (select i.image_url from product_images i where i.product_id = f.id
      order by (i.is_cover and i.warna is not null and btrim(i.warna) <> '') desc,
               (i.warna is not null and btrim(i.warna) <> '') desc,
               coalesce(i.sort_order, 0) asc,
               i.id::text asc
      limit 1),
    f.total_variants,
    f.total_stok,
    f.aman_count,
    f.menipis_count,
    f.habis_count,
    count(*) over () as total_count
  from filtered f
  order by f.nama_produk asc, f.id asc
  limit greatest(p_limit, 1) offset greatest(p_offset, 0);
$$;

-- Hanya backend (service role) yang boleh memanggil fungsi ini.
revoke all on function public.inventory_products(text, text, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.inventory_products(text, text, integer, integer, integer) to service_role;
