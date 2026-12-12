import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { db } = vi.hoisted(() => ({
  db: {
    user: { update: vi.fn() },
    course: { findUnique: vi.fn(), findMany: vi.fn() },
    enrollment: { findMany: vi.fn() },
    order: { updateMany: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), count: vi.fn() },
    event: { create: vi.fn() },
    $transaction: vi.fn(),
  },
}));
vi.mock("@/lib/db", () => ({ db }));

import { createOrder } from "@/lib/orders";
import { reviewCount, reviewQueue } from "@/lib/admin-review";
import type { CurrentUser } from "@/lib/auth-guard";

const user = { id: "u1", email: "a@b.test", name: "A" } as CurrentUser;
const buy = () => createOrder(user, "c1", "081234567890");
const savedNote = () => db.order.updateMany.mock.calls.at(-1)![0].data.note as string;

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubEnv("MAYAR_API_KEY", "test-key");
  db.$transaction.mockImplementation((fn: (tx: typeof db) => unknown) => fn(db));
  db.course.findUnique.mockResolvedValue({ id: "c1", status: "PUBLISHED", archivedAt: null, priceRupiah: 70000, title: "K", bundleCourseIds: null });
  db.course.findMany.mockResolvedValue([]);
  db.enrollment.findMany.mockResolvedValue([]);
  db.order.findFirst.mockResolvedValue(null);
  db.order.create.mockResolvedValue({ id: "o1", status: "PENDING", amount: 70000, expiresAt: new Date(Date.now() + 1000) });
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("Mayar menolak membuat tagihan", () => {
  it("permintaan kembar: alasan tercatat dan pembeli diminta menunggu semenit", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ statusCode: 429, messages: "Duplicate request detected. Please wait 1 minute before trying again." }, { status: 429 })));
    expect(await buy()).toMatchObject({ ok: false, error: expect.stringMatching(/satu menit/) });
    expect(db.order.updateMany.mock.calls.at(-1)![0].data.status).toBe("FAILED");
    expect(savedNote()).toBe("Gagal membuat invoice: HTTP 429: Duplicate request detected. Please wait 1 minute before trying again.");
  });

  it("data pribadi dan token tidak ikut tersimpan, dan pembeli tidak melihat alasan teknis", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ messages: `Invalid a@b.test 6281234567890 Bearer ${"x".repeat(60)}` }, { status: 400 })));
    const r = await buy();
    expect(r).toMatchObject({ ok: false, error: expect.not.stringMatching(/HTTP|Invalid/) });
    expect(savedNote()).toBe("Gagal membuat invoice: HTTP 400: Invalid [email] [nomor] [token]");
  });

  it("jawaban HTML diringkas", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(`<html><h1>Bad gateway</h1>${"a ".repeat(900)}</html>`, { status: 502 })));
    await buy();
    expect(savedNote()).toMatch(/HTTP 502: Bad gateway/);
    expect(savedNote().length).toBeLessThan(250);
  });

  it.each([
    [new DOMException("x", "TimeoutError"), /tidak menjawab/],
    [new TypeError("fetch failed"), /tidak bisa terhubung/],
  ])("gangguan jaringan punya alasan sendiri", async (error, reason) => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(error));
    expect(await buy()).toMatchObject({ ok: false });
    expect(savedNote()).toMatch(reason);
  });
});

describe("tagihan gagal di Perlu ditinjau", () => {
  const row = (id: string, userId: string, courseId = "c1") => ({ id, userId, courseId, amount: 70000, createdAt: new Date(), note: "Gagal membuat invoice", user: { name: userId, email: "" }, course: { id: courseId, title: "K", bundleCourseIds: null } });

  it("satu baris per akun dan kursus, tanpa yang sudah punya akses atau sudah memesan lagi", async () => {
    db.order.count.mockResolvedValue(0);
    db.enrollment.findMany.mockResolvedValue([{ userId: "punya", courseId: "c1" }]);
    db.order.findMany.mockImplementation(async ({ where }: { where: Record<string, unknown> }) => {
      if (where.status === "FAILED") return [row("baru", "u1"), row("lama", "u1"), row("lain", "u1", "c2"), row("x", "punya"), row("y", "ulang")];
      if (where.OR) return [{ userId: "ulang", courseId: "c1" }];
      return [];
    });
    const q = await reviewQueue();
    expect(q.failed.map((o) => o.id)).toEqual(["baru", "lain"]);
    expect(q.total).toBe(2);
    expect(await reviewCount()).toBe(2);
  });
});
