/** Awalan catatan otomatis pada tagihan yang gagal dibuat. Antrean Perlu ditinjau mencari awalan ini. */
export const INVOICE_FAILED_NOTE = "Gagal membuat invoice";

/** Penolakan dari Mayar. `reason` sudah dibersihkan dan aman disimpan di catatan tagihan. */
export class MayarError extends Error {
  constructor(readonly reason: string, readonly status?: number) {
    super(`Mayar: ${reason}`);
    this.name = "MayarError";
  }
}

const MAX_REASON = 200;

/** Buang data pribadi dan token yang mungkin dipantulkan Mayar, lalu ringkas jadi satu baris. */
function clean(text: string) {
  return text
    .replace(/<[^>]*>/g, " ")
    .replace(/Bearer\s+\S+/gi, "[token]")
    .replace(/\S+@\S+/g, "[email]")
    .replace(/[\w-]{40,}(\.[\w-]+)*/g, "[token]")
    .replace(/\+?\d[\d\s-]{7,}\d/g, "[nomor]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_REASON);
}

/** Baca alasan dari respons gagal. Mayar memakai `messages`, sebagian endpoint memakai `message`. */
export async function mayarErrorFrom(res: Response, status = res.status): Promise<MayarError> {
  const body = await res.text().catch(() => "");
  let detail: unknown = body;
  try {
    const json = JSON.parse(body) as { messages?: unknown; message?: unknown; error?: unknown } | null;
    detail = json?.messages ?? json?.message ?? json?.error ?? "";
  } catch {
    // Bukan JSON, misalnya halaman galat HTML. Pakai teksnya.
  }
  const text = clean(typeof detail === "string" ? detail : JSON.stringify(detail));
  return new MayarError(text ? `HTTP ${status}: ${text}` : `HTTP ${status}`, status);
}

/** Alasan singkat untuk catatan admin. Galat tak dikenal tidak disalin mentah. */
export function invoiceFailureReason(e: unknown): string {
  if (e instanceof MayarError) return e.reason;
  const name = e instanceof Error ? e.name : "";
  if (name === "TimeoutError" || name === "AbortError") return "Mayar tidak menjawab dalam 15 detik";
  if (e instanceof TypeError) return "Server tidak bisa terhubung ke Mayar";
  return "Kesalahan tak dikenal, cek log server";
}

/** Pesan untuk pembeli. 429 berarti permintaan kembar atau terlalu sering; Mayar meminta jeda satu menit. */
export function invoiceFailureMessage(e: unknown): string {
  return e instanceof MayarError && e.status === 429
    ? "Permintaan tagihan terlalu cepat. Tunggu sekitar satu menit, lalu coba lagi."
    : "Pembayaran belum bisa dibuat saat ini. Coba lagi sebentar lagi.";
}
