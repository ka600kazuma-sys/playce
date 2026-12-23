import { jobAuthorized } from "@/lib/domain/jobAuth";
import { sendDayBeforeReminders } from "@/lib/repo/eventPush";

// 前日リマインドの送信(定期実行から、1日1回呼ぶ内部用)。ブラウザ用ではない。
// 認証は参加番号の自動配布と同じ合言葉。何度呼んでも、同じ開催のリマインドは1回だけ。
const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(req: Request) {
  if (!jobAuthorized(req.headers.get("authorization"))) return json(401, { error: "unauthorized" });
  try { return json(200, { ok: true, ...(await sendDayBeforeReminders()) }); } catch { return json(500, { error: "failed" }); }
}
