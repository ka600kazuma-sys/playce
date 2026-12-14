"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { MEMBER_COOKIE } from "@/lib/auth/member";
import { SESSION_COOKIE, SESSION_MAX_AGE_MS, getAdmin } from "@/lib/auth/session";
import { record } from "@/lib/repo/adminAudit";
import { createMemberAdminSession, grantedAdmin, loginPredatesReset } from "@/lib/repo/adminSessions";
import { getMemberBySession } from "@/lib/repo/members";
import { allow } from "@/lib/repo/ratelimit";

// 利用を許可されたメンバーが、アプリのメニューから管理者画面に入る。入力は受け取らない:
// 誰かは参加者のログイン(Cookie)からだけ決め、許可されているかをサーバーで確かめてから、管理者セッションを発行する。
export async function enterAdminAction() {
  const memberToken = (await cookies()).get(MEMBER_COOKIE)?.value;
  const member = memberToken ? await getMemberBySession(memberToken).catch(() => null) : null;
  if (!memberToken || !member) redirect("/login?next=%2F");
  const current = await getAdmin();
  if (current && !current.member) redirect("/admin"); // パスワードでログイン中の人は、そのまま
  const grant = await grantedAdmin(member.id).catch(() => null);
  if (!grant || !(await allow("adminenter", member.id))) redirect("/");
  if (await loginPredatesReset(member.id, memberToken)) redirect(`/settings?err=${encodeURIComponent("管理者画面に入るには、一度ログアウトして、新しいパスワードでログインし直してください。")}`);
  if (current?.id !== member.id) { // 許可の版が変わったセッションは、getAdmin() が null になるため作り直す
    const { token } = await createMemberAdminSession(member.id, memberToken, grant.grantedAt);
    (await cookies()).set(SESSION_COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/", maxAge: SESSION_MAX_AGE_MS / 1000 });
  }
  await record({ name: grant.name, role: "staff" }, "login", "管理者画面に入室");
  redirect("/admin");
}
