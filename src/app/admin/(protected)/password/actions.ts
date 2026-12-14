"use server";
import { redirect } from "next/navigation";
import { adminSessionToken, requireOwner } from "@/lib/auth/session";
import { hashPassword, passwordChangeProblem } from "@/lib/domain/password";
import { legacyDisabled } from "@/lib/repo/adminSessions";
import { changeAdminPassword } from "@/lib/repo/adminPassword";
import { allow, requestIp } from "@/lib/repo/ratelimit";

// 共有パスワードの変更。全ての操作ができる人の、ログイン中のセッションからのみ(現在のパスワードは聞かない。忘れたときのための機能)。
// 代わりにセッションを再検証し、回数制限と2回入力の一致確認を入れる。パスワードの値はログにもURLにも出さない。
export async function changePasswordAction(fd: FormData) {
  const admin = await requireOwner(); // 共有パスワードは全ての操作ができる権限そのもの
  const stopped = await legacyDisabled().catch(() => null);
  if (stopped !== false) redirect(`/admin/password?err=${stopped ? "stopped" : "error"}`);
  const problem = passwordChangeProblem(fd.get("password"), fd.get("confirm"));
  if (problem) redirect(`/admin/password?err=${problem.code}`);
  if (!(await allow("adminpw", await requestIp()))) redirect("/admin/password?err=ratelimit");
  const token = await adminSessionToken();
  if (!token) redirect("/admin/login");
  let ok = true;
  try {
    await changeAdminPassword(await hashPassword(String(fd.get("password"))), token, admin);
  } catch {
    ok = false;
  }
  redirect(ok ? "/admin/password?ok=1" : "/admin/password?err=error");
}
