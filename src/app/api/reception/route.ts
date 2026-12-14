import { eventName, record, regName } from "@/lib/repo/adminAudit";
import { getAdmin } from "@/lib/auth/session";
import { sameOriginOf } from "@/lib/auth/allowlist";
import { applyCheckInOp, recordPayment } from "@/lib/repo/reception";
import { isOpId } from "@/lib/domain/offline";

// オフライン受付の同期用(主催者のみ)。受付チェックと支払いを、操作ID(冪等性キー)つきで1件ずつ受け取る。
// 画面を隠すだけでは保護にならないため、ここでも getAdmin() と同一オリジンを毎回確認する。
const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const idOk = (s: unknown): s is string => typeof s === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(s);

export async function POST(req: Request) {
  if (!sameOriginOf(req.headers) || req.headers.get("x-requested-with") !== "playce") return json(403, { error: "forbidden" });
  const admin = await getAdmin();
  if (!admin) return json(401, { error: "ログインが必要です" });
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return json(400, { error: "invalid" }); }
  if (!idOk(b.eventId) || !idOk(b.regId) || !isOpId(b.opId)) return json(400, { error: "invalid" });
  try {
    if (b.type === "checkin" && typeof b.value === "boolean" && typeof b.expect === "boolean") {
      const r = await applyCheckInOp(b.eventId, b.opId, b.regId, b.value, b.expect, b.force === true, admin.name, admin.role === "owner");
      if (r === "ok") await record(admin, "entry", async () => `${await eventName(b.eventId as string)}の${await regName(b.eventId as string, b.regId as string)}を${b.value ? "受付" : "受付取り消し"}(オフライン同期)`, `op_${b.eventId}_${b.opId}`);
      return json(r === "ok" ? 200 : r === "conflict" ? 409 : 400, { result: r });
    }
    if (b.type === "pay" && typeof b.amountYen === "number") {
      if (admin.role !== "owner") return json(403, { error: "この操作をする権限がありません" });
      const r = await recordPayment(b.eventId, b.opId, [{ regId: b.regId, amountYen: b.amountYen }], admin.name); // opId が冪等性キー
      if (r === "ok") await record(admin, "money", async () => `${await eventName(b.eventId as string)}の${await regName(b.eventId as string, b.regId as string)}から${b.amountYen}円を受け取り(オフライン同期)`, `pay_${b.eventId}_${b.opId}`);
      return json(r === "ok" ? 200 : 400, { result: r });
    }
    return json(400, { error: "invalid" });
  } catch {
    return json(500, { error: "処理できませんでした" });
  }
}
