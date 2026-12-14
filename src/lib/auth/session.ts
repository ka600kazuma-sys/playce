import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { fingerprint } from "@/lib/domain/password";
import { isTokenShape } from "@/lib/domain/registration";
import { effectiveAdminPasswordHash } from "@/lib/repo/adminPassword";
import { isValidSession } from "@/lib/repo/adminSessions";

export const SESSION_COOKIE = "playce_admin";
export { SESSION_MS as SESSION_MAX_AGE_MS } from "@/lib/repo/adminSessions";

// 操作の記録に残す呼び名(ADMIN_EMAILS の先頭。なければ「管理者」)。
const label = () => (process.env.ADMIN_EMAILS ?? "").split(",").map((s) => s.trim()).filter(Boolean)[0] ?? "管理者";

// Cookie に入っている主催者セッションのトークン(無ければ null)。パスワード変更で本人のセッションを維持するために使う。
export async function adminSessionToken(): Promise<string | null> {
  return (await cookies()).get(SESSION_COOKIE)?.value ?? null;
}

// Cookie のセッションを、有効期限とパスワードの版まで含めて検証する。主催者でなければ null。
// ハッシュは管理画面で変更した分(Firestore)を優先し、無ければ環境変数の初期分。取得に失敗したら主催者として扱わない。
export async function getAdmin() {
  const value = await adminSessionToken();
  if (!value || !isTokenShape(value)) return null;
  try {
    const hash = await effectiveAdminPasswordHash();
    if (!hash) return null;
    return (await isValidSession(value, fingerprint(hash))) ? { uid: "owner", email: label() } : null;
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
