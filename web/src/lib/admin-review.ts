import { cache } from "react";
import { db } from "@/lib/db";
import { unlockedCourseIds } from "@/lib/bundle";
import { INVOICE_FAILED_NOTE } from "@/lib/mayar-error";

const HOUR = 3600000;

/** Tagihan yang menunggu lebih dari satu jam tetapi belum kedaluwarsa. */
const stalePending = () => ({ status: "PENDING", createdAt: { lt: new Date(Date.now() - HOUR) }, expiresAt: { gt: new Date() } });

/** Kursus draf yang sudah diajukan pengajar dan belum pernah diputuskan setelahnya. */
const submittedDrafts = cache(async () => {
  const drafts = await db.course.findMany({ where: { status: "DRAFT", archivedAt: null }, select: { id: true, title: true, updatedAt: true, teacher: { select: { displayName: true } } } });
  if (!drafts.length) return [];
  const logs = await db.auditLog.findMany({
    where: { targetType: "Course", targetId: { in: drafts.map((d) => d.id) }, action: { in: ["COURSE_SUBMIT", "COURSE_STATUS"] } },
    orderBy: { createdAt: "desc" },
    select: { targetId: true, action: true, createdAt: true },
  });
  const last = new Map<string, { action: string; createdAt: Date }>();
  for (const l of logs) if (!last.has(l.targetId)) last.set(l.targetId, l);
  return drafts.flatMap((d) => { const l = last.get(d.id); return l?.action === "COURSE_SUBMIT" ? [{ ...d, submittedAt: l.createdAt }] : []; });
});

/** Tagihan lunas yang belum punya pendaftaran. Paket dicek per kursus isinya; akses yang sengaja dicabut (REVOKED) tidak ikut. */
const paidWithoutAccess = cache(async () => {
  const paid = await db.order.findMany({
    where: { status: "PAID", paidAt: { gte: new Date(Date.now() - 60 * 24 * HOUR) } },
    orderBy: { paidAt: "desc" },
    take: 200,
    select: { id: true, amount: true, paidAt: true, userId: true, courseId: true, user: { select: { name: true, email: true } }, course: { select: { id: true, title: true, bundleCourseIds: true } } },
  });
  if (!paid.length) return [];
  const enrolled = await db.enrollment.findMany({ where: { userId: { in: paid.map((o) => o.userId) } }, select: { userId: true, courseId: true } });
  const has = new Set(enrolled.map((e) => `${e.userId}:${e.courseId}`));
  return paid.filter((o) => unlockedCourseIds(o.course).some((id) => !has.has(`${o.userId}:${id}`)));
});

/** Tagihan yang ditolak Mayar dalam 30 hari terakhir dan pembelinya belum berhasil memesan lagi. Satu baris per akun dan kursus. */
const failedInvoices = cache(async () => {
  const failed = await db.order.findMany({
    where: { status: "FAILED", mayarId: null, note: { startsWith: INVOICE_FAILED_NOTE }, createdAt: { gte: new Date(Date.now() - 30 * 24 * HOUR) } },
    orderBy: { createdAt: "desc" },
    take: 500,
    select: { id: true, amount: true, createdAt: true, note: true, userId: true, courseId: true, user: { select: { name: true, email: true } }, course: { select: { id: true, title: true, bundleCourseIds: true } } },
  });
  if (!failed.length) return [];
  const userId = { in: [...new Set(failed.map((o) => o.userId))] };
  const [enrolled, retried] = await Promise.all([
    db.enrollment.findMany({ where: { userId }, select: { userId: true, courseId: true } }),
    db.order.findMany({ where: { userId, OR: [{ status: "PAID" }, { status: "PENDING", expiresAt: { gt: new Date() } }] }, select: { userId: true, courseId: true } }),
  ]);
  const has = new Set(enrolled.map((e) => `${e.userId}:${e.courseId}`));
  const seen = new Set(retried.map((o) => `${o.userId}:${o.courseId}`));
  return failed.filter((o) => {
    const key = `${o.userId}:${o.courseId}`;
    if (seen.has(key) || unlockedCourseIds(o.course).every((id) => has.has(`${o.userId}:${id}`))) return false;
    seen.add(key);
    return true;
  });
});

export async function reviewQueue() {
  const [drafts, pending, noAccess, failed] = await Promise.all([
    submittedDrafts(),
    db.order.findMany({ where: stalePending(), orderBy: { createdAt: "asc" }, take: 50, select: { id: true, amount: true, createdAt: true, user: { select: { name: true, email: true } }, course: { select: { title: true } } } }),
    paidWithoutAccess(),
    failedInvoices(),
  ]);
  return { drafts, pending, noAccess, failed, total: drafts.length + pending.length + noAccess.length + failed.length };
}

/** Hitungan untuk lencana menu; sama dengan isi halaman Perlu ditinjau. */
export async function reviewCount() {
  const [drafts, pending, noAccess, failed] = await Promise.all([submittedDrafts(), db.order.count({ where: stalePending() }), paidWithoutAccess(), failedInvoices()]);
  return drafts.length + pending + noAccess.length + failed.length;
}
