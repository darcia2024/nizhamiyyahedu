import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {createInvoice,fetchTransaction,mayarSimulated} from "@/lib/mayar";
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
describe("Mayar adapter contract",()=>{
  it("uses payments/create with the locked order amount, moving a V1 base to V2",async()=>{
    vi.stubEnv("MAYAR_API_KEY","test-key");vi.stubEnv("MAYAR_API_BASE","https://api.mayar.io/hl/v1");
    const request=vi.fn().mockResolvedValue(Response.json({data:{id:"invoice1",link:"https://merchant.myr.id/test"}}));vi.stubGlobal("fetch",request);
    await createInvoice({orderId:"o1",name:"Uji",email:"user@contoh.test",mobile:"6281234567890",amount:99000,description:"Kelas",redirectUrl:"http://localhost:3200/dashboard/pembayaran/o1",expiresAt:new Date(2030,1,1)});
    expect(request.mock.calls[0][0]).toBe("https://api.mayar.io/hl/v2/payments/create");
    expect(JSON.parse(request.mock.calls[0][1].body)).toMatchObject({amount:99000,extraData:{orderId:"o1"}});
  });
  it.each([["paid","PAID"],["unpaid","PENDING"],["expired","EXPIRED"],["failed","FAILED"]])("maps %s without trusting a browser callback",async(status,result)=>{vi.stubEnv("MAYAR_API_KEY","test-key");vi.stubGlobal("fetch",vi.fn().mockResolvedValue(Response.json({data:{id:"invoice1",status,amount:99000}})));expect((await fetchTransaction("invoice1"))?.status).toBe(result);});
  it("rejects mismatched provider identity",async()=>{vi.stubEnv("MAYAR_API_KEY","test-key");vi.stubGlobal("fetch",vi.fn().mockResolvedValue(Response.json({data:{id:"another",status:"paid",amount:99000}})));expect(await fetchTransaction("invoice1")).toBeNull();});
  it("accepts the Hostinger base URL when the primary variable is empty", async () => {
    vi.stubEnv("MAYAR_API_KEY", " test-key ");
    vi.stubEnv("MAYAR_API_BASE", "");
    vi.stubEnv("MAYAR_BASE_URL", " https://api.mayar.club/hl/v1/ ");
    const request = vi.fn().mockResolvedValue(Response.json({ data: { id: "invoice1", amount: 99000 } }));
    vi.stubGlobal("fetch", request);

    await fetchTransaction("invoice1");

    expect(request).toHaveBeenCalledWith(
      "https://api.mayar.club/hl/v2/payments/invoice1",
      expect.objectContaining({ headers: { Authorization: "Bearer test-key" } }),
    );
  });
  it("never enables simulated payments in production",()=>{vi.stubEnv("NODE_ENV","production");vi.stubEnv("MAYAR_API_KEY","");expect(mayarSimulated()).toBe(false);});
  describe("API V2", () => {
    const params = { orderId: "o1", name: "Uji", email: "user@contoh.test", mobile: "6281234567890", amount: 99000, description: "Kelas", redirectUrl: "https://situs.test/kembali", expiresAt: new Date(2030, 1, 1) };
    const invoice = () => Response.json({ statusCode: 200, data: { id: "invoice1", link: "https://merchant.myr.id/pl/x" } });
    // Modul diimpor ulang karena penolakan redirectUrl diingat selama proses hidup.
    const load = async () => { vi.resetModules(); return import("@/lib/mayar"); };
    const body = (request: ReturnType<typeof vi.fn>, i: number) => JSON.parse(request.mock.calls[i][1].body);
    const stub = (...responses: Response[]) => { const f = vi.fn(); responses.forEach((r) => f.mockResolvedValueOnce(r)); vi.stubGlobal("fetch", f); return f; };
    beforeEach(() => { vi.stubEnv("MAYAR_API_KEY", "test-key"); vi.stubEnv("MAYAR_API_BASE", ""); vi.stubEnv("MAYAR_BASE_URL", ""); });

    it("memakai V2 secara bawaan", async () => {
      const request = stub(invoice());
      await (await load()).createInvoice(params);
      expect(request.mock.calls[0][0]).toBe("https://api.mayar.id/hl/v2/payments/create");
      expect(body(request, 0).redirectUrl).toBe(params.redirectUrl);
    });

    it("membuat ulang tanpa redirectUrl bila Mayar tidak mendukungnya, dan mengingatnya", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const request = stub(Response.json({ statusCode: 400, messages: "redirectUrl is not supported on payment requests and was not saved" }, { status: 400 }), invoice(), invoice());
      const mayar = await load();
      expect(await mayar.createInvoice(params)).toEqual({ id: "invoice1", link: "https://merchant.myr.id/pl/x" });
      expect(body(request, 1)).not.toHaveProperty("redirectUrl");
      expect(body(request, 1)).toMatchObject({ amount: 99000, extraData: { orderId: "o1" } });
      await mayar.createInvoice(params);
      expect(request).toHaveBeenCalledTimes(3);
      expect(body(request, 2)).not.toHaveProperty("redirectUrl");
    });

    it("dua pembeli bersamaan sama-sama dapat tagihan saat redirectUrl pertama kali ditolak", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => "redirectUrl" in JSON.parse(String(init.body))
        ? Response.json({ statusCode: 400, messages: "redirectUrl is not supported on payment requests and was not saved" }, { status: 400 })
        : invoice()));
      const mayar = await load();
      expect(await Promise.all([mayar.createInvoice(params), mayar.createInvoice(params)])).toHaveLength(2);
    });

    it("tidak mengulang untuk penolakan lain", async () => {
      const request = stub(Response.json({ statusCode: 400, messages: "Validation Error" }, { status: 400 }));
      await expect((await load()).createInvoice(params)).rejects.toMatchObject({ status: 400, reason: "HTTP 400: Validation Error" });
      expect(request).toHaveBeenCalledTimes(1);
    });

    it("menganggap gagal bila HTTP 200 tetapi statusCode di isinya gagal", async () => {
      stub(Response.json({ statusCode: 429, messages: "Duplicate request detected." }), Response.json({ statusCode: 404, data: { id: "invoice1", status: "paid", amount: 99000 } }));
      const mayar = await load();
      await expect(mayar.createInvoice(params)).rejects.toMatchObject({ status: 429, reason: "HTTP 429: Duplicate request detected." });
      expect(await mayar.fetchTransaction("invoice1")).toBeNull();
    });
  });
});
