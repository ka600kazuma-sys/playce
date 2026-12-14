"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE, requireOwner } from "@/lib/auth/session";
import { changeOwnPassword, createAccount, disableAccount, grantMember, resetAccount, revokeMember, setLegacyDisabled, type Result } from "@/lib/repo/adminAccounts";
import type { Admin } from "@/lib/repo/adminSessions";
import { allow } from "@/lib/repo/ratelimit";

// 管理者アカウントと利用許可の管理は、全ての操作ができる人(owner)だけ。パスワードは URL・ログに出さない。
const back = (kind: "ok" | "err", msg: string): never => redirect(`/admin/accounts?${kind}=${encodeURIComponent(msg)}`);
const s = (fd: FormData, k: string) => String(fd.get(k) ?? "");

async function run(guard: () => Promise<Admin>, done: string, fn: (admin: Admin) => Promise<Result>): Promise<never> {
  const admin = await guard();
  if (!(await allow("adminaccount", admin.id ?? "legacy"))) return back("err", "短時間に操作が集中しています。しばらくしてからお試しください。");
  let r: Result;
  try { r = await fn(admin); } catch { r = { ok: false, message: "処理できませんでした。時間をおいて再度お試しください。" }; }
  return r.ok ? back("ok", done) : back("err", r.message);
}
const twice = (fd: FormData): Result | null => (s(fd, "password") === s(fd, "password2") ? null : { ok: false, message: "確認用のパスワードが一致しません" });

export async function addAdminAction(fd: FormData) {
  return run(requireOwner, "追加しました。名前とパスワードを本人に伝えてください。", async (a) => twice(fd) ?? createAccount(s(fd, "name"), s(fd, "password"), a));
}
export async function disableAdminAction(id: string, fd: FormData) {
  return run(requireOwner, "無効にしました。その人はすぐにログアウトされます。", async (a) => (fd.get("confirm") === "on" ? disableAccount(id, a) : { ok: false, message: "確認のチェックを入れてください" }));
}
export async function resetAdminAction(id: string, fd: FormData) {
  return run(requireOwner, "パスワードを再設定して有効にしました。", async (a) => twice(fd) ?? resetAccount(id, s(fd, "password"), a));
}
export async function changePasswordAction(fd: FormData) {
  return run(requireOwner, "パスワードを変更しました。ほかの端末はログアウトされます。", async (a) => {
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    if (!a.id || !token) return { ok: false, message: "個人アカウントでログインしてください" };
    return twice(fd) ?? changeOwnPassword(a.id, s(fd, "current"), s(fd, "password"), token);
  });
}
export async function legacyLoginAction(disabled: boolean, fd: FormData) {
  return run(requireOwner, disabled ? "共有パスワードでのログインを停止しました。" : "共有パスワードでのログインを再開しました。",
    async (a) => (fd.get("confirm") === "on" ? setLegacyDisabled(disabled, a) : { ok: false, message: "確認のチェックを入れてください" }));
}
export async function grantMemberAction(fd: FormData) {
  return run(requireOwner, "利用を許可しました。その人がアプリにログインすると、メニューに「管理者画面」が出ます。", async (a) => (fd.get("confirm") === "on" ? grantMember(s(fd, "memberId"), a) : { ok: false, message: "確認のチェックを入れてください" }));
}
export async function revokeMemberAction(memberId: string, fd: FormData) {
  return run(requireOwner, "利用を停止しました。すぐに使えなくなります。", async (a) => (fd.get("confirm") === "on" ? revokeMember(memberId, a) : { ok: false, message: "確認のチェックを入れてください" }));
}
