import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { db, getCurrentUser, reviewQueue } = vi.hoisted(() => ({
  db: { order: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() }, auditLog: { create: vi.fn() }, $transaction: vi.fn() },
  getCurrentUser: vi.fn(),
  reviewQueue: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/auth-guard", () => ({ getCurrentUser, canManageCourse: vi.fn() }));
vi.mock("@/lib/admin-review", () => ({ reviewQueue }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }));

import { markInvoiceFailureHandled } from "@/app/actions/manage";
import { AdminReview } from "@/components/manage/AdminReview";

const form = () => { const fd = new FormData(); fd.set("orderId", "o1"); return fd; };

describe("menandai tagihan gagal sudah ditangani", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    db.order.findUnique.mockResolvedValue({ id: "o1", userId: "u1", courseId: "c1", status: "FAILED" });
    db.order.findMany.mockResolvedValue([{ id: "o1", note: "Gagal membuat invoice: HTTP 429" }, { id: "o0", note: "Gagal membuat invoice" }]);
  });

  it("menandai semua percobaan dan tetap menyimpan alasannya", async () => {
    getCurrentUser.mockResolvedValue({ id: "a", role: "ADMIN", name: "Admin", email: "" });
    expect(await markInvoiceFailureHandled(null as never, form())).toMatchObject({ ok: true });
    expect(db.order.update.mock.calls.map((c) => c[0])).toEqual([
      { where: { id: "o1" }, data: { note: "Sudah ditangani. Gagal membuat invoice: HTTP 429" } },
      { where: { id: "o0" }, data: { note: "Sudah ditangani. Gagal membuat invoice" } },
    ]);
    expect(db.auditLog.create).toHaveBeenCalledTimes(1);
  });

  it("menolak selain admin", async () => {
    getCurrentUser.mockResolvedValue({ id: "t", role: "TEACHER", name: "T", email: "" });
    expect(await markInvoiceFailureHandled(null as never, form())).toMatchObject({ ok: false });
    expect(db.order.update).not.toHaveBeenCalled();
  });

  it("tampil di halaman beserta alasan dan tombolnya", async () => {
    reviewQueue.mockResolvedValue({ drafts: [], pending: [], noAccess: [], total: 1, failed: [{ id: "o1", amount: 70000, createdAt: new Date(), note: "Gagal membuat invoice: HTTP 429", user: { name: "Pembeli", email: "" }, course: { title: "Kelas" } }] });
    const html = renderToStaticMarkup(createElement("div", null, await AdminReview()));
    for (const text of ["Tagihan gagal dibuat (1)", "Pembeli", "HTTP 429", "Sudah ditangani"]) expect(html).toContain(text);
  });
});