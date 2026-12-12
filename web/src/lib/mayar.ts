/**
 * Klien Mayar. Tanpa MAYAR_API_KEY (lokal) dipakai mode simulasi:
 * invoice mengarah ke /dev/mayar/[orderId] yang menyediakan tombol "bayar" uji.
 *
 * Kontrak API v2: https://docs.mayar.id/api-reference-v2/reqpayment/create
 * Status: https://docs.mayar.id/api-reference-v2/reqpayment/detail
 * Transaksi sandbox dengan akun merchant tetap wajib sebelum rilis.
 */
import { demoMode } from "@/lib/base-path";
import { MayarError, mayarErrorFrom } from "@/lib/mayar-error";

/** V1 dihentikan Mayar per 1 Oktober 2026. Env server yang masih menunjuk ke /hl/v1 ikut dialihkan ke V2. */
const base = () => (
  process.env.MAYAR_API_BASE?.trim() ||
  process.env.MAYAR_BASE_URL?.trim() ||
  "https://api.mayar.id/hl/v2"
).replace(/\/+$/, "").replace(/\/hl\/v1$/, "/hl/v2");
const key = () => process.env.MAYAR_API_KEY?.trim() ?? "";

export const mayarSimulated = () => (process.env.NODE_ENV !== "production" || demoMode) && !key();

export type Invoice = { id: string; link: string };

export async function createInvoice(p: {
  orderId: string;
  name: string;
  email: string;
  mobile: string;
  amount: number;
  description: string;
  redirectUrl: string;
  expiresAt: Date;
}): Promise<Invoice> {
  if (mayarSimulated()) {
    return { id: `sim_${p.orderId}`, link: `${process.env.APP_URL ?? ""}/dev/mayar/${p.orderId}` };
  }
  if (!key()) throw new MayarError("MAYAR_API_KEY belum diisi di server");
  const create = (withRedirect: boolean) => fetch(`${base()}/payments/create`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key()}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      name: p.name,
      email: p.email,
      mobile: p.mobile,
      amount: p.amount,
      description: p.description,
      ...(withRedirect ? { redirectUrl: p.redirectUrl } : {}),
      expiredAt: p.expiresAt.toISOString(),
      extraData: { orderId: p.orderId },
    }),
    cache: "no-store", signal: AbortSignal.timeout(15000),
  });
  const withRedirect = redirectSupported;
  try {
    return await readInvoice(await create(withRedirect));
  } catch (e) {
    // V2 menolak seluruh tagihan bila redirectUrl tidak bisa disimpan. Pembayaran lebih penting daripada tautan kembali,
    // dan status tetap diperbarui lewat webhook serta pengecekan berkala.
    if (!withRedirect || !(e instanceof MayarError) || e.status !== 400 || !/redirectUrl is not supported/i.test(e.reason)) throw e;
    redirectSupported = false;
    console.warn("[mayar] redirectUrl ditolak, tagihan dibuat tanpa tautan kembali");
    return readInvoice(await create(false));
  }
}

/** Diingat selama proses hidup supaya tagihan berikutnya tidak ditolak dulu. */
let redirectSupported = true;

async function readInvoice(res: Response): Promise<Invoice> {
  const copy = res.clone();
  const json = (await res.json().catch(() => null)) as { statusCode?: number; data?: { id?: string; link?: string } } | null;
  if (!res.ok || rejected(json)) throw await mayarErrorFrom(copy, res.ok ? json?.statusCode : undefined);
  if (!json?.data?.id || !json.data.link) throw new MayarError("Respons Mayar tidak lengkap", res.status);
  return { id: json.data.id, link: json.data.link };
}

/** V2 kadang menjawab HTTP 200 dengan statusCode gagal di isi respons. Yang di isi respons yang berlaku. */
const rejected = (json: { statusCode?: number } | null) => typeof json?.statusCode === "number" && json.statusCode >= 400;

export type MayarTx = { status: "PAID" | "PENDING" | "FAILED" | "EXPIRED"; amount: number; currency: string; orderId?: string };

/** Ambil ulang transaksi langsung ke Mayar (server-to-server). Mode simulasi membaca order lokal di pemanggil. */
export async function fetchTransaction(mayarId: string): Promise<MayarTx | null> {
  if (mayarSimulated()) return null;
  if (!key()) return null;
  const res = await fetch(`${base()}/payments/${encodeURIComponent(mayarId)}`, {
    headers: { Authorization: `Bearer ${key()}` },
    cache: "no-store", signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) return null;
  const json = (await res.json()) as { statusCode?: number; data?: { id?:string; status?: string; amount?: number; currency?:string; extraData?: { orderId?: string } } };
  if (rejected(json)) return null;
  const d = json.data;
  if (!d || d.id !== mayarId || !Number.isSafeInteger(d.amount) || Number(d.amount)<0) return null;
  const s = String(d.status ?? "").toLowerCase();
  const status = s === "paid" || s === "success" || s === "settled" ? "PAID" : s === "expired" ? "EXPIRED" : s === "failed" ? "FAILED" : "PENDING";
  return { status, amount: Number(d.amount), currency: (d.currency??"IDR").toUpperCase(), orderId: d.extraData?.orderId };
}
