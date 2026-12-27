"use client";
import { usePathname } from "next/navigation";

// 運営画面(/admin)では、メニューを画面の下にまとめる。ほかの管理画面は、これまでどおり上に出す。
export function AdminChrome({ menu, children }: { menu: React.ReactNode; children: React.ReactNode }) {
  const home = usePathname() === "/admin";
  return (
    <>
      {!home && <header className="mb-4 space-y-2 text-sm print:hidden">{menu}</header>}
      {children}
      {home && <footer className="mt-8 space-y-3 border-t border-[#d8e0ec] pt-5 text-sm print:hidden">{menu}</footer>}
    </>
  );
}
