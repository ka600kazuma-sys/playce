// タグかざし受付(/checkin)の判定(画面・保存に依存しない純粋関数)。
import { createHmac, timingSafeEqual } from "node:crypto";

// 受け付ける時間: 開始の2時間前から、終了の1時間後まで。時刻の差で比べるため、startAt が +09:00 でも Z でも同じ結果になる。
export const CHECKIN_BEFORE_MS = 2 * 3600e3;
export const CHECKIN_AFTER_MS = 3600e3;
export type CheckinPhase = "ongoing" | "upcoming" | "ended";
type Times = { startAt: string; endAt: string };
export function checkinPhase(e: Times, now: number): CheckinPhase | null {
  const s = new Date(e.startAt).getTime(), en = new Date(e.endAt).getTime();
  if (!Number.isFinite(s) || !Number.isFinite(en) || now < s - CHECKIN_BEFORE_MS || now > en + CHECKIN_AFTER_MS) return null;
  return now < s ? "upcoming" : now <= en ? "ongoing" : "ended";
}

// 受付時間内のイベントが複数あるときの順番: ①開催中 → これから → 終了直後 ②本人の申込があるもの ③かざしたタグの競技 ④時刻が近いもの
// (開催中は開始が新しい順、これからは開始が早い順、終了直後は終了が新しい順)。
const PHASE_ORDER: Record<CheckinPhase, number> = { ongoing: 0, upcoming: 1, ended: 2 };
export function rankForCheckin<T extends Times & { id: string; sport: string }>(events: T[], now: number, mine: ReadonlySet<string> = new Set(), sport?: string | null): T[] {
  const near = (e: T, p: CheckinPhase) => (p === "upcoming" ? new Date(e.startAt).getTime() : -new Date(p === "ongoing" ? e.startAt : e.endAt).getTime());
  return events.flatMap((e) => { const p = checkinPhase(e, now); return p ? [{ e, p }] : []; })
    .sort((a, b) => PHASE_ORDER[a.p] - PHASE_ORDER[b.p]
      || Number(mine.has(b.e.id)) - Number(mine.has(a.e.id))
      || Number(b.e.sport === sport) - Number(a.e.sport === sport)
      || near(a.e, a.p) - near(b.e, b.p)
      || a.e.id.localeCompare(b.e.id))
    .map((x) => x.e);
}

// ニックネームの一致(全角半角・大文字小文字・空白の違いは同じとみなす)。同じ人の申込を、二重に作らないための照合に使う。
export const sameNick = (a: string, b: string) => {
  const k = (s: string) => s.normalize("NFKC").replace(/\s+/g, "").toLowerCase();
  return k(a) === k(b);
};

// 主催者の画面の区分(申込の元)。タグで受け付けたかは、別に checkInVia === "tag" で示す。
export const TAG_SOURCE = "tag";             // タグで当日参加した会員(事前申込なし)
export const TAG_GUEST_SOURCE = "tag_guest"; // ニックネームだけで参加
export function entryLabel(source: string, linked = false): string {
  switch (source) {
    case "web": return "事前申込(アプリ)";
    case "guest_web": return linked ? "Web申込・アプリ連携済み" : "Web申込";
    case TAG_GUEST_SOURCE: return "ニックネームのみ";
    case TAG_SOURCE: return "当日参加(アプリ)";
    case "qr_walkin": return "当日参加(QR)";
    case "walkin": return "飛び入り(当日)";
    case "admin": return "主催者が追加";
    case "ops": return "運営画面で追加";
    default: return "事前申込(アプリ)";
  }
}

// 廃止していた会場タグのURL(/stamp/t/{競技}/{版.署名})の検証。書き込み済みのタグを、そのまま受付の入口として使う(付与の条件は /checkin と同じ)。
export function verifyOldTagToken(secret: string, sport: string, version: number, token: string): boolean {
  if (secret.length < 16 || !/^\d{1,6}\.[A-Za-z0-9_-]{32}$/.test(token)) return false;
  const [v, mac] = token.split(".");
  if (Number(v) !== version) return false;
  const a = Buffer.from(mac), b = Buffer.from(createHmac("sha256", secret).update(`stamp-tag:v2:${sport}:${version}`).digest("base64url").slice(0, 32));
  return a.length === b.length && timingSafeEqual(a, b);
}
