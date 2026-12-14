import { NextResponse } from "next/server";
import { sameOriginOf } from "@/lib/auth/allowlist";
import { allow, requestIp } from "@/lib/repo/ratelimit";
import { SESSION_COOKIE, SESSION_MAX_AGE_MS } from "@/lib/auth/session";
import { LEGACY_NAME, UNKNOWN_NAME } from "@/lib/domain/adminAccount";
import { fingerprint, verifyPassword } from "@/lib/domain/password";
import { findAccount } from "@/lib/repo/adminAccounts";
import { record, type Actor } from "@/lib/repo/adminAudit";
import { effectiveAdminPasswordHash } from "@/lib/repo/adminPassword";
import { createSession, legacyDisabled } from "@/lib/repo/adminSessions";

const secure = process.env.NODE_ENV === "production";
const deny = (status: number, message: string) => NextResponse.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });

// 存在しない名前でも同じだけ計算して、名前の有無が時間でわからないようにする(このハッシュに合うパスワードはない)。
const DUMMY = `scrypt$16384$8$1$${"A".repeat(22)}$${"A".repeat(43)}`;

// 主催者のログイン。名前があれば個人アカウント、空なら共有パスワード(移行期間)。
// 同一オリジンのみ・IPごとの回数制限・失敗時の待ち時間つき。理由(どちらが違うか等)は区別して伝えない。
export async function POST(req: Request) {
  if (!sameOriginOf(req.headers)) return deny(403, "forbidden");
  if (!(await allow("login", await requestIp(req.headers)))) return deny(429, "試行回数が多すぎます。10分ほど待ってからお試しください。");
  let body: { name?: unknown; password?: unknown };
  try { body = (await req.json()) ?? {}; } catch { return deny(400, "bad request"); }
  const password = body.password, name = typeof body.name === "string" ? body.name.trim() : "";
  if (typeof password !== "string" || password.length === 0 || password.length > 400 || name.length > 100) return deny(400, "bad request");

  const fail = async (who: Actor) => {
    await record(who, "login", "ログインに失敗"); // 入力された文字は残さない(名前欄にパスワードを打つことがあるため)
    await new Promise((r) => setTimeout(r, 1000)); // 総当たりを遅くする
    return deny(401, name ? "名前またはパスワードが違います。" : "パスワードが違います。");
  };
  const startedAt = Date.now();
  let pwv: string, accountId: string | undefined, who: Actor;
  try {
    if (name) {
      const a = await findAccount(name);
      const ok = await verifyPassword(password, a?.passwordHash ?? DUMMY);
      if (!a || !ok || !a.active) return fail(a ? { name: a.name, role: "owner" } : UNKNOWN_NAME);
      pwv = fingerprint(a.passwordHash); accountId = a.id; who = { name: a.name, role: "owner" };
    } else {
      // 管理画面で変更した分(Firestore)を優先し、無ければ環境変数の初期分。読めないときは旧パスワードへ戻さない(503)。
      const hash = await effectiveAdminPasswordHash();
      if (!hash) return deny(503, "ログインの準備ができていません。名前を入力してお試しください。");
      if (!(await verifyPassword(password, hash))) return fail({ name: LEGACY_NAME, role: "owner" });
      if (await legacyDisabled()) return deny(401, "共有パスワードは停止されています。名前を入力してログインしてください。");
      pwv = fingerprint(hash); who = { name: LEGACY_NAME, role: "owner" };
    }
  } catch {
    return deny(503, "いまログインできません。時間をおいてお試しください。");
  }
  const { token } = await createSession(pwv, accountId, startedAt);
  await record(who, "login", "ログイン");
  const res = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  res.cookies.set(SESSION_COOKIE, token, { httpOnly: true, secure, sameSite: "strict", path: "/", maxAge: SESSION_MAX_AGE_MS / 1000 });
  return res;
}
