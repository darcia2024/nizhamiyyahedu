import { PrismaClient } from "@prisma/client";
import { runtimeDatabaseUrl } from "@/lib/db-url";

// Satu PrismaClient per proses. Di pengembangan disimpan di globalThis supaya hot reload tidak membuka koneksi baru terus.
const g = globalThis as unknown as { prisma?: PrismaClient };

const url = runtimeDatabaseUrl(process.env.DATABASE_URL, Boolean(process.env.VERCEL));

export const db = g.prisma ?? new PrismaClient(url ? { datasourceUrl: url } : undefined);
if (process.env.NODE_ENV !== "production") g.prisma = db;
