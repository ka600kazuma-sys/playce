import { cookies } from "next/headers";
import { sameOriginOf } from "@/lib/auth/allowlist";
import { SESSION_COOKIE, getAdmin } from "@/lib/auth/session";
import { allow } from "@/lib/repo/ratelimit";
import { saveAdminSubscription } from "@/lib/repo/adminPush";

// この端末を「主催者宛ての通知先」にする。主催者のログインがある場合だけ(本文の値で主催者扱いにはしない)。
const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(req: Request) {
  if (!sameOriginOf(req.headers) || req.headers.get("x-requested-with") !== "playce") return json(403, { error: "forbidden" });
  const session = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!session || !(await getAdmin())) return json(401, { error: "ログインが必要です" });
  if (!(await allow("push", "admin"))) return json(429, { error: "短時間に操作が集中しています" });
  const raw = await req.text().catch(() => "");
  if (raw.length > 10_000) return json(413, { error: "invalid" });
  let token: unknown;
  try { token = JSON.parse(raw)?.token; } catch { return json(400, { error: "invalid" }); }
  if (typeof token !== "string") return json(400, { error: "invalid" });
  try {
    const r = await saveAdminSubscription(session, token);
    return json(r === "ok" ? 200 : 400, { result: r });
  } catch {
    return json(500, { error: "処理できませんでした" });
  }
}
