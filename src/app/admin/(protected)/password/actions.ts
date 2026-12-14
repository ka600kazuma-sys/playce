"use server";
import { redirect } from "next/navigation";
import { adminSessionToken, requireAdmin } from "@/lib/auth/session";
import { hashPassword, passwordChangeProblem } from "@/lib/domain/password";
import { changeAdminPassword } from "@/lib/repo/adminPassword";
import { allow, requestIp } from "@/lib/repo/ratelimit";

// 主催者パスワードの変更。ログイン中のセッションからのみ(現在のパスワードは聞かない。忘れたときのための機能)。
// 代わりにセッションを再検証し、回数制限と2回入力の一致確認を入れる。パスワードの値はログにもURLにも出さない。
export async function changePasswordAction(fd: FormData) {
  await requireAdmin();
  const problem = passwordChangeProblem(fd.get("password"), fd.get("confirm"));
  if (problem) redirect(`/admin/password?err=${problem.code}`);
  if (!(await allow("adminpw", await requestIp()))) redirect("/admin/password?err=ratelimit");
  const token = await adminSessionToken();
  if (!token) redirect("/admin/login");
  let ok = true;
  try {
    await changeAdminPassword(await hashPassword(String(fd.get("password"))), token);
  } catch {
    ok = false;
  }
  redirect(ok ? "/admin/password?ok=1" : "/admin/password?err=error");
}
