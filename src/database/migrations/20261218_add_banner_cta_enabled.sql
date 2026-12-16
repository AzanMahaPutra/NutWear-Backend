-- Phase 4: toggle ON/OFF tombol CTA banner. Default TRUE = banner lama tetap menampilkan tombol.
-- Aditif & aman dijalankan ulang. Jalankan SEBELUM deploy backend Phase 4.
alter table public.banners add column if not exists cta_enabled boolean not null default true;

-- Muat ulang cache skema PostgREST (API Supabase).
notify pgrst, 'reload schema';
