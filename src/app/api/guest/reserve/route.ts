import { headers } from "next/headers";
import { publicOrigin } from "@/lib/domain/origin";
import { allow, requestIp } from "@/lib/repo/ratelimit";
import { formSecret } from "@/lib/repo/formtoken";
import { guestCompanionsSchema, guestIdemHash, guestNicknameSchema, isIdemKeyShape } from "@/lib/domain/guest";
import { reserveGuest } from "@/lib/repo/guest";
import { parseHeardFrom } from "@/lib/domain/attribution";

export const dynamic = "force-dynamic";
const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });

// ゲストWeb予約。ログイン不要。同一オリジンの fetch だけを受け付ける。成功は { ok:true } のときだけ(それ以外は「予約できていない」)。
// 500/ネットワークエラーのときは結果が不明のため、同じ冪等キーでの再送を案内する(再送しても1件にまとまる)。
export async function POST(req: Request) {
  const h = await headers();
  const origin = publicOrigin({ configured: process.env.PUBLIC_ORIGIN, forwardedHost: h.get("x-forwarded-host"), host: h.get("host"), allowHeaders: process.env.NODE_ENV !== "production" });
  const o = req.headers.get("origin");
  if (!origin || (o !== null && o !== origin) || req.headers.get("x-requested-with") !== "guest") return json(403, { ok: false, code: "forbidden" });
  let b: { eventId?: unknown; nickname?: unknown; key?: unknown; members?: unknown; website?: unknown; heardFrom?: unknown };
  try { b = await req.json(); } catch { return json(400, { ok: false, code: "invalid" }); }
  if (typeof b !== "object" || b === null || typeof b.eventId !== "string" || !isIdemKeyShape(b.key)) return json(400, { ok: false, code: "invalid" });
  if (typeof b.website === "string" && b.website !== "") return json(400, { ok: false, code: "invalid" }); // 隠し欄(ボット)
  const nick = guestNicknameSchema.safeParse(b.nickname);
  if (!nick.success) return json(400, { ok: false, code: "invalid", message: nick.error.issues[0].message });
  const mem = guestCompanionsSchema.safeParse(b.members ?? []);
  if (!mem.success) return json(400, { ok: false, code: "invalid", message: mem.error.issues[0].message });
  const secret = formSecret();
  if (!secret) return json(503, { ok: false, code: "error" });
  if (!(await allow("guestres", await requestIp())) || !(await allow("guestkey", guestIdemHash(b.eventId.slice(0, 64), b.key)))) return json(429, { ok: false, code: "busy" });
  try {
    const r = await reserveGuest(b.eventId, nick.data, b.key, secret, mem.data, parseHeardFrom(b.heardFrom));
    if (!r.ok) return json(r.code === "not_found" ? 404 : 409, { ok: false, code: r.code });
    return json(200, { ok: true, reservationNo: r.reservationNo, path: `/g/${b.eventId}/m/${r.token}`, replay: r.replay });
  } catch { return json(500, { ok: false, code: "error" }); }
}
