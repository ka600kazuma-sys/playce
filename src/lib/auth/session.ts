import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { MEMBER_COOKIE } from "@/lib/auth/member";
import { getSessionOwner } from "@/lib/repo/adminSessions";
import { opsPreview, PREVIEW_ROLE_COOKIE } from "@/lib/preview/mode";

// プレビュー(開発サーバー+フラグ、ダミーデータのみ)では、ログインなしで画面を確認できる。
const previewAdmin = (role?: string): NonNullable<Awaited<ReturnType<typeof getSessionOwner>>> =>
  role === "staff" ? { name: "プレビュー担当者", role: "staff", id: null } : { name: "プレビュー主催者", role: "owner", id: null };

export const SESSION_COOKIE = "playce_admin";
export { SESSION_MS as SESSION_MAX_AGE_MS } from "@/lib/repo/adminSessions";

// Cookie に入っている主催者セッションのトークン(無ければ null)。共有パスワードの変更で本人のセッションを維持するために使う。
export async function adminSessionToken(): Promise<string | null> {
  return (await cookies()).get(SESSION_COOKIE)?.value ?? null;
}

// Cookie のセッションを、有効期限・パスワードの版・アカウントの有効状態まで含めて検証する。主催者でなければ null。
// name は操作の記録に残す呼び名。id は個人アカウントのID(共有パスワードのログインは null)。
export async function getAdmin() {
  const jar = await cookies();
  if (opsPreview()) return previewAdmin(jar.get(PREVIEW_ROLE_COOKIE)?.value);
  const value = jar.get(SESSION_COOKIE)?.value;
  if (!value) return null;
  try {
    return await getSessionOwner(value, jar.get(MEMBER_COOKIE)?.value);
  } catch {
    return null;
  }
}

// 管理画面・管理用 Server Action の入口で必ず呼ぶ。画面を隠すだけでは保護にならない。
export async function requireAdmin() {
  const admin = await getAdmin();
  if (!admin) redirect("/admin/login");
  return admin;
}

// お金・スタンプ・クーポン・アカウント管理は、主催者だけ。副主催者は拒否する(画面の非表示だけに頼らない)。
export async function requireOwner() {
  const admin = await requireAdmin();
  if (admin.role !== "owner") redirect("/admin?denied=1");
  return admin;
}
