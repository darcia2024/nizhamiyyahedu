"use client";
import { useEffect } from "react";
import { withBase } from "@/lib/base-path";

// Server memutus sambungan yang diam 60 detik, dan membuka sambungan baru ke sana kadang macet belasan detik.
const EVERY_MS = 40_000;
const TIMEOUT_MS = 4_000;
const TRIES = 3;

/**
 * Menjaga sambungan ke server tetap terbuka selama halaman dilihat, dan menyiapkannya lagi begitu aplikasi dibuka dari latar
 * belakang, supaya tap berikutnya tidak harus menunggu sambungan baru. Hanya meminta header satu berkas kecil.
 */
export function KeepConnection() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    let stopped = false;
    let busy = false;
    const ping = async () => {
      if (busy || document.visibilityState !== "visible" || !navigator.onLine) return;
      busy = true;
      for (let i = 0; i < TRIES && !stopped; i++) {
        const ctl = new AbortController();
        const t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
        try {
          await fetch(withBase("/icon-192.png"), { method: "HEAD", cache: "no-store", credentials: "same-origin", signal: ctl.signal });
          break;
        } catch { /* macet atau terputus: coba lagi */ } finally { clearTimeout(t); }
      }
      busy = false;
    };
    const timer = setInterval(ping, EVERY_MS);
    document.addEventListener("visibilitychange", ping);
    window.addEventListener("online", ping);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", ping);
      window.removeEventListener("online", ping);
    };
  }, []);
  return null;
}