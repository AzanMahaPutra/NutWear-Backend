-- Phase 3: hapus kolom products.berat (form admin & aplikasi tidak lagi memakainya).
-- Jalankan SETELAH backend dan frontend Phase 3 ter-deploy (backend lama masih menulis kolom ini).
-- Tanpa CASCADE: kalau ada view/objek lain yang bergantung, perintah gagal dan tidak ada yang berubah.
-- Aman dijalankan ulang. Kolom deskripsi TIDAK disentuh.
alter table public.products drop column if exists berat;

-- Muat ulang cache skema PostgREST (API Supabase).
notify pgrst, 'reload schema';
