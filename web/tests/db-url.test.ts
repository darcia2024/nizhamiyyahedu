import { describe, expect, it } from "vitest";
import { runtimeDatabaseUrl } from "@/lib/db-url";

const url = (n: number) => `postgresql://u:p@h:6543/postgres?pgbouncer=true&connection_limit=${n}&sslmode=require`;

describe("batas koneksi database", () => {
  it("dinaikkan di server yang hidup terus, tanpa mengubah bagian lain", () => expect(runtimeDatabaseUrl(url(1), false)).toBe(url(8)));
  it("tetap 1 di serverless", () => expect(runtimeDatabaseUrl(url(1), true)).toBe(url(1)));
  it("tidak menurunkan angka yang sengaja lebih besar", () => expect(runtimeDatabaseUrl(url(20), false)).toBe(url(20)));
  it("tanpa connection_limit dibiarkan memakai bawaan Prisma", () => {
    expect(runtimeDatabaseUrl("postgresql://h/db?pgbouncer=true", false)).toBe("postgresql://h/db?pgbouncer=true");
    expect(runtimeDatabaseUrl(undefined, false)).toBeUndefined();
  });
});
