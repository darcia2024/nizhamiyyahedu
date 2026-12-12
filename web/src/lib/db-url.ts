const SERVER_CONNECTIONS = 8;

/**
 * connection_limit=1 dibuat untuk fungsi serverless (Vercel), yang tiap instansnya melayani satu permintaan. Di server yang
 * hidup terus (Hostinger) angka itu membuat semua query semua pengunjung antre di satu koneksi: Promise.all jadi percuma
 * dan halaman admin butuh beberapa detik. Di sana batasnya dinaikkan; pooler Supabase yang membagi koneksi ke database.
 */
export function runtimeDatabaseUrl(url: string | undefined, serverless: boolean): string | undefined {
  if (!url || serverless) return url;
  return url.replace(/([?&]connection_limit=)(\d+)/, (all, key: string, n: string) => (Number(n) < SERVER_CONNECTIONS ? `${key}${SERVER_CONNECTIONS}` : all));
}
