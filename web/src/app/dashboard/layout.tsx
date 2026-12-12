import { Suspense } from "react";
import type { Metadata } from "next";
import { NavProgress } from "@/components/NavProgress";

export const metadata: Metadata = { title: { default: "Dashboard", template: "%s · Nizhamiyyah Edu" }, robots: { index: false, follow: false } };

/** `modal` adalah slot paralel: detail kelas tampil sebagai pop-up di atas halaman dashboard mana pun (lihat @modal). */
export default function DashboardLayout({ children, modal }: { children: React.ReactNode; modal: React.ReactNode }) {
  return <><Suspense fallback={null}><NavProgress /></Suspense>{children}{modal}</>;
}
