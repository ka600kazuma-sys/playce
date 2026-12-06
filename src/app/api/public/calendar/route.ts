import { listPublicEvents } from "@/lib/repo/events";
import { allow, requestIp } from "@/lib/repo/ratelimit";

export const dynamic = "force-dynamic";

// 案内サイト(別オリジン)のカレンダー用。予約システムと同じ公開データを、読み取り専用で返す。
// 返すのは公開フィールドだけ(参加者・ニックネーム・定員・備考・管理情報は含めない)。CORSは案内サイトのオリジンだけに許可する。
const ALLOWED = new Set(["https://playce-e1455.web.app", "https://playce-e1455.firebaseapp.com"]);
const DAY = 24 * 60 * 60 * 1000;

function cors(req: Request): Record<string, string> {
  const o = req.headers.get("origin");
  const dev = process.env.NODE_ENV !== "production" && !!o && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(o);
  return { Vary: "Origin", ...(o && (ALLOWED.has(o) || dev) ? { "Access-Control-Allow-Origin": o } : {}) };
}

export async function OPTIONS(req: Request) {
  return new Response(null, { status: 204, headers: { ...cors(req), "Access-Control-Allow-Methods": "GET", "Access-Control-Max-Age": "86400" } });
}

export async function GET(req: Request) {
  const h = { ...cors(req), "Cache-Control": "public, max-age=30, s-maxage=30" };
  if (!(await allow("pubcal", await requestIp()))) return Response.json({ error: "busy" }, { status: 429, headers: { ...h, "Cache-Control": "no-store" } });
  try {
    const since = Date.now() - 62 * DAY;
    const events = (await listPublicEvents())
      .filter((e) => new Date(e.startAt).getTime() >= since)
      .map((e) => ({ id: e.id, sport: e.sport, title: e.title, startAt: e.startAt, endAt: e.endAt, venue: e.venue, feeYen: e.feeYen, status: e.status }));
    return Response.json({ events }, { headers: h });
  } catch {
    return Response.json({ error: "unavailable" }, { status: 503, headers: { ...h, "Cache-Control": "no-store" } });
  }
}
