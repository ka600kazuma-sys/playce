import { cookies } from "next/headers";
import { sameOriginOf } from "@/lib/auth/allowlist";
import { MEMBER_COOKIE, getMember } from "@/lib/auth/member";
import { SESSION_COOKIE, getAdmin } from "@/lib/auth/session";
import { removeAdminSubscription } from "@/lib/repo/adminPush";
import { allow } from "@/lib/repo/ratelimit";
import { removeSubscription, saveSubscription } from "@/lib/repo/push";

// 通知の登録(POST)・解除(DELETE)。会員IDはログインのセッションからだけ決める(本文の値は使わない)。
const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

async function handle(req: Request, op: "save" | "remove") {
  if (!sameOriginOf(req.headers) || req.headers.get("x-requested-with") !== "playce") return json(403, { error: "forbidden" });
  const member = await getMember();
  const session = (await cookies()).get(MEMBER_COOKIE)?.value;
  if (!member || !session) return json(401, { error: "ログインが必要です" });
  if (!(await allow("push", member.id))) return json(429, { error: "短時間に操作が集中しています" });
  const raw = await req.text().catch(() => "");
  if (raw.length > 10_000) return json(413, { error: "invalid" });
  let b: { token?: unknown; previous?: unknown };
  try { b = JSON.parse(raw) ?? {}; } catch { return json(400, { error: "invalid" }); }
  if (typeof b.token !== "string") return json(400, { error: "invalid" });
  try {
    const r = op === "save"
      ? await saveSubscription(member.id, session, b.token, typeof b.previous === "string" ? b.previous : undefined)
      : await removeSubscription(member.id, b.token);
    // 主催者の端末で通知を OFF にしたら、主催者宛ての通知も止める。
    const admin = op === "remove" && r === "ok" && (await getAdmin()) ? (await cookies()).get(SESSION_COOKIE)?.value : undefined;
    if (admin) await removeAdminSubscription(admin, b.token);
    return json(r === "ok" ? 200 : 400, { result: r });
  } catch {
    return json(500, { error: "処理できませんでした" });
  }
}

export const POST = (req: Request) => handle(req, "save");
export const DELETE = (req: Request) => handle(req, "remove");
