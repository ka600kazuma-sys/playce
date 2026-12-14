"use client";
import { useRouter } from "next/navigation";
// 許可されたメンバーは、管理者画面を出るだけ(アプリのログインは続く)。
export function LogoutButton({ member = false }: { member?: boolean }) {
  const router = useRouter();
  return (
    <button className="rounded border px-3 py-1" onClick={async () => {
      await fetch("/api/auth/session", { method: "DELETE" });
      router.replace(member ? "/" : "/admin/login"); router.refresh();
    }}>{member ? "管理者画面を出る" : "ログアウト"}</button>
  );
}
