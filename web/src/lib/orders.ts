import { db } from "@/lib/db";
import { ORDER_TTL_HOURS, type OrderStatus } from "@/lib/constants";
import { normalizePhone } from "@/lib/phone";
import { createInvoice, fetchTransaction, mayarSimulated } from "@/lib/mayar";
import { INVOICE_FAILED_NOTE, invoiceFailureMessage, invoiceFailureReason } from "@/lib/mayar-error";
import { unlockedCourseIds } from "@/lib/bundle";
import type { CurrentUser } from "@/lib/auth-guard";
import { discountedAmount, normalizeVoucherCode, voucherProblem } from "@/lib/vouchers";
import { Prisma } from "@prisma/client";

export type CreateOrderResult =
  | { ok: true; redirectUrl: string; orderId: string; reused: boolean; amount: number; free?: boolean }
  | { ok: false; error: string; field?: string };

type VoucherClient = Pick<Prisma.TransactionClient, "voucher" | "order">;

/** Cari voucher dan periksa aturannya. Tagihan aktif ikut dihitung supaya kuota tidak terlampaui. */
export async function resolveVoucher(client: VoucherClient, rawCode: unknown, user: { id: string; email: string }, course: { id: string; priceRupiah: number }) {
  const code = normalizeVoucherCode(rawCode);
  const v = await client.voucher.findUnique({ where: { code } });
  if (!v) return { ok: false as const, error: "Kode voucher tidak ditemukan." };
  const activeOrPaid = { OR: [{ status: "PAID" }, { status: "PENDING", expiresAt: { gt: new Date() } }] };
  const [uses, usedByUser] = await Promise.all([
    client.order.count({ where: { voucherId: v.id, ...activeOrPaid } }),
    client.order.count({ where: { voucherId: v.id, userId: user.id, ...activeOrPaid } }),
  ]);
  const problem = voucherProblem(v, { courseId: course.id, price: course.priceRupiah, email: user.email, uses, usedByUser });
  return problem ? { ok: false as const, error: problem } : { ok: true as const, voucher: v };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const appUrl = () => (process.env.APP_URL ?? "").replace(/\/$/, "");

/** Status yang ditampilkan: PENDING yang sudah lewat expiresAt dianggap EXPIRED (kedaluwarsa malas). */
export function effectiveStatus(o: { status: string; expiresAt: Date }): OrderStatus {
  if (o.status === "PENDING" && o.expiresAt.getTime() < Date.now()) return "EXPIRED";
  return o.status as OrderStatus;
}

export async function expirePendingOrders(): Promise<number> {
  const r = await db.order.updateMany({
    where: { status: "PENDING", expiresAt: { lt: new Date() } },
    data: { status: "EXPIRED" },
  });
  return r.count;
}

/** PRD 10.1: satu PENDING aktif per (user, kursus); klik ganda mengembalikan order yang sama. */
export async function createOrder(user: CurrentUser, courseId: string, whatsappRaw: string, voucherCode?: string): Promise<CreateOrderResult> {
  const phone = normalizePhone(whatsappRaw);
  if (!phone.ok) return { ok: false, error: phone.message, field: "whatsapp" };

  const course = await db.course.findUnique({ where: { id: courseId } });
  if (!course || course.status !== "PUBLISHED" || course.archivedAt) {
    return { ok: false, error: "Kursus ini tidak tersedia." };
  }
  if (course.priceRupiah <= 0) return { ok: false, error: "Kursus ini gratis, gunakan tombol Daftar gratis." };

  // Paket bundling dianggap sudah dimiliki bila semua kursus isinya sudah aktif.
  const unlocks = unlockedCourseIds(course);
  const enrolled = await db.enrollment.findMany({ where: { userId: user.id, courseId: { in: unlocks } } });
  if (enrolled.some((e) => e.status === "REVOKED")) return { ok: false, error: "Aksesmu dinonaktifkan admin. Hubungi pengelola dulu ya." };
  if (enrolled.filter((e) => e.status === "ACTIVE").length === unlocks.length) {
    return { ok: false, error: unlocks.length > 1 ? "Kamu sudah punya semua kelas di paket ini." : "Kamu sudah terdaftar di kursus ini." };
  }

  await db.user.update({ where: { id: user.id }, data: { whatsapp: phone.value } });

  // Cari atau buat order PENDING secara atomik.
  const reserve = () => db.$transaction(async (tx) => {
    const now = new Date();
    await tx.order.updateMany({
      where: { userId: user.id, courseId, status: "PENDING", expiresAt: { lt: now } },
      data: { status: "EXPIRED" },
    });
    const existing = await tx.order.findFirst({ where: { userId: user.id, courseId, status: "PENDING" } });
    if (existing) {
      // Tagihan lama harganya sudah tetap dan tautannya masih hidup, jadi voucher tidak bisa ditempelkan ke sana.
      if (voucherCode) return { rejected: "Masih ada tagihan yang menunggu pembayaran. Batalkan dulu di halaman Transaksi, lalu pakai vouchernya." };
      return { order: existing, created: false };
    }
    const applied = voucherCode ? await resolveVoucher(tx, voucherCode, user, course) : null;
    if (applied && !applied.ok) return { rejected: applied.error };
    const voucher = applied?.ok ? applied.voucher : null;
    const o = await tx.order.create({
      data: {
        userId: user.id,
        courseId,
        amount: voucher ? discountedAmount(course.priceRupiah, voucher) : course.priceRupiah,
        whatsapp: phone.value,
        expiresAt: new Date(now.getTime() + ORDER_TTL_HOURS * 3600 * 1000),
        ...(voucher ? { voucherId: voucher.id, voucherCode: voucher.code, originalAmount: course.priceRupiah } : {}),
      },
    });
    return { order: o, created: true };
    // Serializable hanya saat memakai voucher, supaya dua pembeli terakhir tidak melewati kuota bersamaan.
  }, voucherCode ? { isolationLevel: Prisma.TransactionIsolationLevel.Serializable } : undefined);
  let reservation: Awaited<ReturnType<typeof reserve>> | undefined;
  for(let attempt=0;attempt<4;attempt++) {
    try { reservation=await reserve(); break; }
    catch(e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError) || !["P2002","P2034","P1008"].includes(e.code)) throw e;
      await sleep(100*(attempt+1));
    }
  }
  if(!reservation) return {ok:false,error:"Tagihan sedang diproses. Coba lagi sebentar."};
  if ("rejected" in reservation) return { ok: false, error: reservation.rejected ?? "Voucher tidak bisa dipakai.", field: "voucher" };
  const {order,created}=reservation;

  // Diskon 100%: tidak ada yang ditagih, jadi tidak melewati Mayar dan akses langsung dibuka.
  if (created && order.amount === 0) {
    const settled = await settleOrder(order.id, 0);
    if (settled !== "paid") return { ok: false, error: "Voucher belum bisa diproses. Coba lagi sebentar." };
    return { ok: true, redirectUrl: "", orderId: order.id, reused: false, amount: 0, free: true };
  }

  if (!created) {
    // Mungkin request lain sedang membuat invoice. Tunggu sebentar bila belum ada tautan.
    let o = order;
    for (let i = 0; i < 12 && !o.payUrl; i++) {
      await sleep(250);
      o = (await db.order.findUnique({ where: { id: order.id } })) ?? o;
    }
    if (!o.payUrl) return { ok: false, error: "Tagihan sedang dibuat. Coba lagi beberapa detik lagi." };
    return { ok: true, redirectUrl: o.payUrl, orderId: o.id, reused: true, amount: o.amount };
  }

  let invoice: Awaited<ReturnType<typeof createInvoice>>;
  try {
    invoice = await createInvoice({
      orderId: order.id,
      name: user.name ?? user.email,
      email: user.email,
      mobile: phone.value,
      amount: order.amount,
      description: `Kursus ${course.title}`,
      redirectUrl: `${appUrl()}/dashboard/pembayaran/${order.id}`,
      expiresAt: order.expiresAt,
    });
  } catch (e) {
    console.error("[orders] gagal membuat invoice", e);
    await db.order.updateMany({
      where: { id: order.id, status: "PENDING", payUrl: null },
      data: { status: "FAILED", note: `${INVOICE_FAILED_NOTE}: ${invoiceFailureReason(e)}` },
    });
    return { ok: false, error: invoiceFailureMessage(e) };
  }

  try {
    await db.order.update({ where: { id: order.id }, data: { mayarId: invoice.id, payUrl: invoice.link } });
  } catch (e) {
    // Pertahankan reservasi untuk menghindari invoice kedua ketika penyimpanan gagal.
    console.error("[orders] gagal menyimpan invoice Mayar", { orderId: order.id, mayarId: invoice.id }, e);
    return { ok: false, error: "Tagihan belum bisa ditampilkan. Hubungi pengelola jika masalah berlanjut." };
  }

  try {
    await db.event.create({ data: { name: "checkout_start", courseId, userId: user.id } });
  } catch (e) {
    console.error("[orders] gagal mencatat checkout_start", { orderId: order.id }, e);
  }
  return { ok: true, redirectUrl: invoice.link, orderId: order.id, reused: false, amount: order.amount };
}

/**
 * Tanya Mayar langsung (server ke server) untuk order yang masih PENDING, lalu perbarui bila sudah lunas atau gagal.
 * Dipakai pop-up pembayaran dan halaman status supaya tidak bergantung pada kecepatan webhook.
 * Tidak melakukan apa-apa di mode simulasi atau bila invoice belum dibuat.
 */
export async function syncOrderWithMayar(order: { id: string; status: string; mayarId: string | null }): Promise<void> {
  if ((order.status !== "PENDING" && order.status !== "CANCELLED") || !order.mayarId || mayarSimulated()) return;
  const tx = await fetchTransaction(order.mayarId);
  if (!tx) return;
  if (tx.status === "PAID" && tx.currency === "IDR" && (!tx.orderId || tx.orderId === order.id)) {
    await settleOrder(order.id, tx.amount);
  } else if (tx.status === "FAILED" || tx.status === "EXPIRED") {
    await db.order.updateMany({ where: { id: order.id, status: "PENDING" }, data: { status: tx.status } });
  }
}

export type CancelResult = "cancelled" | "paid" | "not_found" | "not_pending";

/** Batalkan tagihan milik user yang masih menunggu. Tanya Mayar dulu supaya tagihan yang sudah lunas tidak ikut batal. */
export async function cancelOrder(userId: string, orderId: string): Promise<CancelResult> {
  const order = await db.order.findFirst({ where: { id: orderId, userId } });
  if (!order) return "not_found";
  if (effectiveStatus(order) !== "PENDING") return "not_pending";
  try {
    await syncOrderWithMayar(order);
  } catch (e) {
    console.error("[orders] gagal sinkron sebelum batal", e);
  }
  const { count } = await db.order.updateMany({ where: { id: order.id, status: "PENDING" }, data: { status: "CANCELLED" } });
  if (count) return "cancelled";
  const now = await db.order.findUnique({ where: { id: order.id }, select: { status: true } });
  return now?.status === "PAID" ? "paid" : "not_pending";
}

export type SettleResult = "paid" | "already" | "not_found" | "amount_mismatch" | "cancelled";

/** Tandai lunas dan buka akses, semuanya dalam satu transaksi dan idempoten. */
export async function settleOrder(orderId: string, paidAmount: number): Promise<SettleResult> {
  return db.$transaction(async (tx) => {
    const o = await tx.order.findUnique({ where: { id: orderId } });
    if (!o) return "not_found";
    if (paidAmount !== o.amount) return "amount_mismatch";
    if (o.status === "PAID") return "already";
    // Tautan Mayar tetap bisa dibayar setelah user membatalkan, jadi pembayaran atas tagihan CANCELLED tetap diakui.
    if (o.status === "FAILED") return "cancelled";
    await tx.order.update({ where: { id: o.id }, data: { status: "PAID", paidAt: new Date() } });
    const course = await tx.course.findUnique({ where: { id: o.courseId }, select: { id: true, bundleCourseIds: true } });
    for (const courseId of course ? unlockedCourseIds(course) : [o.courseId]) {
      await tx.enrollment.upsert({
        where: { userId_courseId: { userId: o.userId, courseId } },
        update: { status: "ACTIVE", source: "PAID" },
        create: { userId: o.userId, courseId, status: "ACTIVE", source: "PAID" },
      });
    }
    await tx.event.create({ data: { name: "order_paid", courseId: o.courseId, userId: o.userId } });
    return "paid";
  });
}
