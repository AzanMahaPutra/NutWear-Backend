-- =====================================================================
-- Migration: Dark Overlay / Peredup Cahaya Background Banner (overlay_opacity)
-- Jalankan lewat Supabase SQL Editor. Aman dijalankan berkali-kali
-- (IF NOT EXISTS) dan tidak mengubah data/gambar yang sudah ada.
--
-- Menambahkan kolom overlay_opacity pada tabel banners: tingkat kegelapan lapisan
-- hitam di atas gambar latar (di bawah teks), integer 0-100 (%).
--   0   = tanpa overlay (tampilan lama, default -> banner yang sudah ada tidak berubah)
--   35  = rgba(0, 0, 0, 0.35)
-- =====================================================================

alter table banners
  add column if not exists overlay_opacity smallint not null default 0;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'banners_overlay_opacity_check') then
    alter table banners add constraint banners_overlay_opacity_check check (overlay_opacity between 0 and 100);
  end if;
end $$;

comment on column banners.overlay_opacity is 'Kegelapan overlay hitam di atas gambar latar banner (0-100%). Default 0 = tanpa overlay.';

-- Supabase/PostgREST: muat ulang schema cache agar kolom baru langsung dikenali API.
notify pgrst, 'reload schema';
