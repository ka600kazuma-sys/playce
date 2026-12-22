// 主催者の「運営画面」の計算(画面・保存に依存しない純粋関数)。お金の元データは、既存の入金(payments)と経費(expenses)だけ。
import { personFee, personKey, type PersonOps } from "./reception.ts";
import { CHECKIN_BEFORE_MS } from "./checkin.ts";
import { TAP_AFTER_MS } from "./stamps.ts";

export type Method = "cash" | "paypay";
export type PayChoice = "unpaid" | Method | "exempt";
export const PAY_CHOICES: readonly PayChoice[] = ["unpaid", "cash", "paypay", "exempt"];
export const PAY_LABEL: Record<PayChoice, string> = { unpaid: "未払い", cash: "現金", paypay: "PayPay", exempt: "免除" };

export type OpsReg = {
  id: string; nickname: string; members: string[]; partySize: number; status: string; feeYen: number; paidYen: number;
  source: string; createdAt: number; memberId: string | null; ops?: Record<string, PersonOps>;
};
export type OpsPayment = { id: string; at: number; amountYen: number; voided: boolean; method?: Method; allocations: { regId: string; amountYen: number; person?: string }[] };
export type OpsExpense = { id: string; at: number; description: string; amountYen: number; voided: boolean };

// 支払い状況。received=受付画面で受け取った入金(現金/PayPayの区別がない)。none=参加費0円。
export type PayStatus = PayChoice | "host" | "received" | "none";
export type Person = {
  regId: string; key: string; index: number; name: string; appliedName: string; kind: "app" | "web" | "companion" | "manual";
  companionOf: string | null; memberId: string | null; host: boolean; special: boolean; excluded: boolean;
  feeYen: number; // 表示・請求する参加費(主催者・免除は0)
  baseFeeYen: number; // 調整の免除を外した参加費(編集の初期値)
  ownYen: number; // この画面で付けた入金(1人分として記録されたもの)
  otherYen: number; // 受付画面などの入金のうち、この人に割り当てた分
  status: PayStatus; method: Method | null; remainingYen: number;
};

const WEB_SOURCES = ["guest_web", "tag_guest"];

export function people(regs: OpsReg[], payments: OpsPayment[]): Person[] {
  const live = payments.filter((p) => !p.voided);
  const out: Person[] = [];
  for (const r of [...regs].filter((x) => x.status === "confirmed").sort((a, b) => a.createdAt - b.createdAt)) {
    const list: Person[] = [];
    for (let i = 0; i < r.partySize; i++) {
      const key = personKey(r.members, i), o = r.ops?.[key] ?? {};
      const applied = i === 0 ? r.nickname : r.members[i - 1] ?? `同行者${i}`;
      let ownYen = 0, method: Method | null = null, last = -1;
      for (const p of live) for (const a of p.allocations) if (a.regId === r.id && a.person === key) {
        ownYen += a.amountYen;
        if (p.at >= last) { last = p.at; method = p.method ?? null; }
      }
      list.push({
        regId: r.id, key, index: i, name: o.name || applied, appliedName: applied,
        kind: r.source === "ops" ? "manual" : i > 0 ? "companion" : WEB_SOURCES.includes(r.source) ? "web" : "app",
        companionOf: i > 0 ? r.nickname : null, memberId: i === 0 ? r.memberId : null,
        host: o.host === true, special: o.special === true, excluded: o.excluded === true,
        feeYen: personFee(r, i), baseFeeYen: o.feeYen ?? r.feeYen, ownYen, otherYen: 0,
        status: o.host ? "host" : o.exempt ? "exempt" : "unpaid", method, remainingYen: 0,
      });
    }
    // 1人分に紐づかない入金(受付画面の入金・まとめ払い)は、足りない人へ順に割り当てる(表示用。記録は変えない)。
    // 料金を下げて1人分の入金が余った場合も、その分は同じ申込のほかの人に回る(受付画面の残額と合う)。
    let pool = Math.max(0, r.paidYen - list.reduce((n, p) => n + Math.min(p.ownYen, p.feeYen), 0));
    for (const p of list) { const take = Math.min(pool, Math.max(0, p.feeYen - p.ownYen)); p.otherYen = take; pool -= take; }
    for (const p of list) {
      p.remainingYen = Math.max(0, p.feeYen - p.ownYen - p.otherYen);
      if (p.status !== "unpaid") continue;
      if (p.feeYen === 0) p.status = "none";
      else if (p.ownYen + p.otherYen >= p.feeYen) p.status = p.otherYen === 0 && p.method ? p.method : "received";
    }
    out.push(...list);
  }
  return out;
}

export type Board = {
  participants: Person[]; excluded: Person[];
  count: number; receivedYen: number; expenseYen: number; balanceYen: number;
  unpaidCount: number; unpaidYen: number; cashYen: number; paypayYen: number; otherYen: number;
};

// 入金済み=取消されていない入金の合計(既存の会計画面の「売上」と同じ元データ。二重に数えない)。
export function board(regs: OpsReg[], payments: OpsPayment[], expenses: OpsExpense[]): Board {
  const all = people(regs, payments);
  const participants = all.filter((p) => !p.excluded);
  const sum = (m: Method | undefined) => payments.filter((p) => !p.voided && p.method === m).reduce((n, p) => n + p.amountYen, 0);
  const cashYen = sum("cash"), paypayYen = sum("paypay"), otherYen = sum(undefined);
  const receivedYen = cashYen + paypayYen + otherYen;
  const expenseYen = expenses.filter((e) => !e.voided).reduce((n, e) => n + e.amountYen, 0);
  const unpaid = participants.filter((p) => p.remainingYen > 0);
  return {
    participants, excluded: all.filter((p) => p.excluded), count: participants.length,
    receivedYen, expenseYen, balanceYen: receivedYen - expenseYen,
    unpaidCount: unpaid.length, unpaidYen: unpaid.reduce((n, p) => n + p.remainingYen, 0), cashYen, paypayYen, otherYen,
  };
}

export type EventTotal = { id: string; startAt: string; sport: string; count: number; receivedYen: number; expenseYen: number; balanceYen: number; unpaidYen: number };
export function totalsAll(rows: EventTotal[]) {
  const sum = (k: "count" | "receivedYen" | "expenseYen" | "balanceYen" | "unpaidYen") => rows.reduce((n, r) => n + r[k], 0);
  return { events: rows.length, count: sum("count"), receivedYen: sum("receivedYen"), expenseYen: sum("expenseYen"), balanceYen: sum("balanceYen"), unpaidYen: sum("unpaidYen") };
}
// 集計に入れる開催: お金の記録があるもの。なければ、下書き・中止・延期を除く、当日までの開催。
export function countsInTotals(e: { status: string; startDay: string }, today: string, hasMoney: boolean) {
  return hasMoney || (!["draft", "cancelled", "postponed"].includes(e.status) && e.startDay <= today);
}
// 開催選択の初期値: 今日の開催 → 直近の過去 → 直近の予定。
export function defaultEventId(events: { id: string; day: string; status: string }[], today: string): string | null {
  const live = events.filter((e) => e.status !== "cancelled" && e.status !== "draft");
  const list = live.length ? live : events;
  const asc = [...list].sort((a, b) => a.day.localeCompare(b.day));
  return (asc.find((e) => e.day === today) ?? asc.filter((e) => e.day < today).pop() ?? asc[0])?.id ?? null;
}

// 運営画面で支払いを受け取ったとき、受付(来場)も済んだとみなす時間: 開始の2時間前〜終了の6時間後。
// この時間の外(事前の支払いや、後日の記録の整理)では、受付済みにしない。
export function payMeansArrived(e: { startAt: unknown; endAt: unknown }, now: number): boolean {
  const s = Date.parse(String(e.startAt)), end = Date.parse(String(e.endAt));
  return Number.isFinite(s) && Number.isFinite(end) && now >= s - CHECKIN_BEFORE_MS && now <= end + TAP_AFTER_MS;
}

// 付与済みの表示に添える、本人のカードのいまの状態(本人の画面と見比べるため)。
export type StampCardNow = { at: number | null; lap: number; points: number; enabled: boolean; exists: boolean };
export function stampCardText(c: StampCardNow): string {
  if (!c.exists) return "カードの記録がありません(開発者に知らせてください)";
  return `本人のカード: ${c.lap}周目 ${c.points}/5${c.points === 0 && c.lap > 1 ? "(5ポイント到達で次の周へ)" : ""}${c.enabled ? "" : "・カードOFF(本人の画面では隠れます)"}`;
}

export type StampState = { can: true } | { can: false; given: boolean; reason: string };
export function stampState(p: Pick<Person, "index" | "memberId" | "kind">, sport: string, given: boolean): StampState {
  if (p.index > 0) return { can: false, given: false, reason: "同行者はアカウントがないため対象外" };
  if (!p.memberId) return { can: false, given: false, reason: p.kind === "manual" ? "手動追加はアプリ未登録のため対象外" : "アプリ未登録のため対象外" };
  if (sport !== "badminton" && sport !== "volleyball") return { can: false, given: false, reason: "この競技はスタンプの対象外" };
  return given ? { can: false, given: true, reason: "付与済み" } : { can: true };
}

