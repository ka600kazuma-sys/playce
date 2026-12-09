import { headers } from "next/headers";
import { publicOrigin } from "@/lib/domain/origin";
import { allow, requestIp } from "@/lib/repo/ratelimit";
import { cancelGuestReservation } from "@/lib/repo/guest";

export const dynamic = "force-dynamic";
const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });

// ゲスト予約のキャンセル(確認・キャンセル用トークンが必要)。同一オリジンの fetch だけ。不正なトークンは存在しないものとして扱う。
export async function POST(req: Request) {
  const h = await headers();
  const origin = publicOrigin({ configured: process.env.PUBLIC_ORIGIN, forwardedHost: h.get("x-forwarded-host"), host: h.get("host"), allowHeaders: process.env.NODE_ENV !== "production" });
  const o = req.headers.get("origin");
  if (!origin || (o !== null && o !== origin) || req.headers.get("x-requested-with") !== "guest") return json(403, { ok: false, code: "forbidden" });
  let b: { eventId?: unknown; token?: unknown };
  try { b = await req.json(); } catch { return json(400, { ok: false, code: "invalid" }); }
  if (typeof b !== "object" || b === null || typeof b.eventId !== "string" || typeof b.token !== "string") return json(400, { ok: false, code: "invalid" });
  if (!(await allow("guestmanage", await requestIp()))) return json(429, { ok: false, code: "busy" });
  try {
    const r = await cancelGuestReservation(b.eventId, b.token);
    return r === "ok" || r === "already_cancelled" ? json(200, { ok: true, code: r }) : json(r === "closed" ? 409 : 404, { ok: false, code: r });
  } catch { return json(500, { ok: false, code: "error" }); }
}
