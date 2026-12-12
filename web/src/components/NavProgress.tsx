"use client";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

const GIVE_UP_MS = 15000;

/** Bilah tipis di atas layar sejak tautan diklik sampai halaman barunya tampil, supaya klik langsung terasa ditanggapi. */
export function NavProgress() {
  const at = `${usePathname()}?${useSearchParams()}`;
  // Diisi alamat saat diklik. Dihapus begitu alamat berubah, supaya tombol kembali tidak memunculkan bilah lama.
  const [from, setFrom] = useState<string | null>(null);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download") || a.origin !== location.origin) return;
      if (a.pathname === location.pathname && a.search === location.search) return;
      setFrom(at);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [at]);

  useEffect(() => setFrom(null), [at]);

  useEffect(() => {
    if (from === null) return;
    const t = setTimeout(() => setFrom(null), GIVE_UP_MS);
    return () => clearTimeout(t);
  }, [from]);

  return from === at ? <div className="pwa-progress" role="status" aria-label="Memuat halaman" /> : null;
}
