"use client";
import Link, { useLinkStatus } from "next/link";
import { CirclePlay, Ellipsis, LayoutGrid, NotebookPen, ShoppingBag } from "lucide-react";
import type { NavKey } from "@/components/AppShell";

// `ahead`: isi halaman diambil lengkap sejak tab bar tampil (disimpan 5 menit di browser), jadi tap tidak menunggu jaringan.
// Catatan tidak ikut: catatan disimpan lewat API tanpa menyegarkan cache ini, sehingga isi yang tampil bisa versi lama.
const TABS = [
  { key: "dashboard", href: "/dashboard", label: "Belajar", Icon: LayoutGrid, ahead: true },
  { key: "kursus", href: "/dashboard/kursus", label: "Kursus", Icon: CirclePlay, ahead: true },
  { key: "katalog", href: "/dashboard/katalog", label: "Katalog", Icon: ShoppingBag, ahead: true },
  { key: "catatan", href: "/dashboard/catatan", label: "Catatan", Icon: NotebookPen, ahead: false },
  { key: "menu", href: "/dashboard/menu", label: "Menu", Icon: Ellipsis, ahead: true },
] as const;
const IN_MENU: NavKey[] = ["menu", "progres", "sertifikat", "pembayaran", "profil", "kelola", "admin"];

/** Menandai tab yang baru ditekan selama halamannya masih dimuat. */
function Pending() {
  const { pending } = useLinkStatus();
  return pending ? <span className="tab-pending" aria-hidden="true" /> : null;
}

/** Tab bar bawah ruang belajar di HP. */
export function StudentTabbar({ active }: { active: NavKey }) {
  return (
    <nav className="tabbar" aria-label="Menu bawah">
      {TABS.map(({ key, href, label, Icon, ahead }) => {
        const current = key === "menu" ? IN_MENU.includes(active) : key === active;
        return (
          <Link key={key} href={href} prefetch={ahead && !current ? true : undefined} aria-current={current ? "page" : undefined}>
            <Icon size={20} aria-hidden="true" />{label}<Pending />
          </Link>
        );
      })}
    </nav>
  );
}