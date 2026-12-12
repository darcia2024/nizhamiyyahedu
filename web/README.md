# Nizhamiyyah Edu - aplikasi

Implementasi Next.js dari PRD di root repo. Aplikasi ada di folder ini; halaman penawaran Vercel masih terpisah di `../penawaran`.

## Jalankan lokal

Gunakan Node.js 22 atau 24.

```powershell
cd web
npm ci
Copy-Item .env.example .env
# Isi AUTH_SECRET, DATABASE_URL, dan DIRECT_URL untuk Postgres pengembangan.
npx prisma generate
npm run db:migrate
npm run db:seed
npm run dev
```

Buka http://localhost:3200. Jika `.env` dan database lokal sudah ada, jangan timpa keduanya; cukup `npm run dev`.

`DEV_LOGIN=1` memberi pilihan akun lokal di `/masuk`:

| Akun contoh | Peran |
|---|---|
| admin@contoh.test | Admin |
| ustadz@contoh.test | Pengajar |
| siswa@contoh.test | User |

Biarkan `DEMO_MODE` kosong di production agar login uji dan simulasi pembayaran tidak aktif. Tanpa kunci Mayar, pembayaran lokal diarahkan ke simulasi milik akun yang sedang masuk.

## Fitur

- Beranda, peta jenjang, katalog dengan pencarian/filter, detail kursus, pratinjau dan halaman informasi.
- Login Google, hak akses per peran, dashboard, kursus saya, progres dan profil.
- Checkout, riwayat/status pembayaran, webhook terautentikasi, pembatasan laju, pelunasan idempoten dan cron kedaluwarsa.
- Admin: ringkasan, kursus/pelajaran, pengajar/foto, user/peran/akses, pembayaran, konten, dokumen legal berversi, catatan aktivitas/CSV dan bantuan.
- Pengajar: kursus milik sendiri, editor matan/catatan, susun pelajaran, ajukan tayang dan ekspor progres user.

## Validasi

```powershell
npm run lint
npm test
npm audit --omit=dev
npm run build
```

Tes integrasi Postgres memakai `TEST_DATABASE_URL` dan dilewati jika variabel itu kosong. Pakai database khusus tes karena tes menerapkan migrasi dan menulis data. Matikan server dev sebelum `npm run build` di Windows agar DLL Prisma dan folder `.next` bisa dipakai oleh proses build.

## Database dan hosting

Skema Prisma memakai PostgreSQL. Untuk database **baru dan kosong**, jalankan `npm run db:migrate`. Untuk database situs lama, cocokkan skema dan riwayat migrasi sebelum menjalankan perintah tersebut. Lihat `../docs/schema-notes.md`.

Foto pengajar disimpan ulang sebagai WebP di `web/uploads/` dan disajikan lewat `/api/media/`. Hosting harus menyediakan disk persisten atau penyimpanan objek yang sesuai. SQLite dan folder upload lokal tidak boleh dipakai apa adanya pada serverless Vercel.

Untuk Hostinger Node.js, pilih framework Next.js, root directory `web`, Node.js 22 atau 24 sesuai pilihan panel, dan build command `npm run build`. Proses `npm start` memakai port dari environment hosting. Siapkan database sebelum build. Gunakan `MAYAR_API_BASE` untuk endpoint Mayar, atau pertahankan `MAYAR_BASE_URL` dari konfigurasi Hostinger lama bila endpoint dan akun merchant cocok.

Jika menjalankan aplikasi langsung di Vercel, gunakan root directory `web`. Konfigurasi Vercel di root repository meneruskan request ke deployment aplikasi lain. Script `vercel-build` menjalankan migrasi dan seed sebelum build, jadi periksa database dan riwayat migrasi sebelum memilih script tersebut.

## Sebelum rilis

1. Cocokkan skema asli dan data, siapkan backup dan staging.
2. Konfigurasi Google OAuth, Mayar sandbox/production, APP_URL, token webhook/cron/monitor, dan secret baru.
3. Jalankan transaksi sandbox sungguhan dan pastikan callback/webhook cocok dengan akun merchant.
4. Masukkan konten/pengajar/video/harga asli dan setujui dokumen legal lewat admin.
5. Setelah akun pengelola login Google, berikan peran pertama lewat `npm run admin:create -- email@domain.com` di hosting yang dipercaya.
6. Pasang cron tiap 15 menit ke `/api/cron/expire-orders` dengan header Bearer CRON_SECRET. Jangan taruh token pada URL publik.

Status pemeriksaan dan hal yang belum teruji ada di `../docs/implementation-status.md`.
