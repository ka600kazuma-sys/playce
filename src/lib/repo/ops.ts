import "server-only";
import { FieldValue } from "firebase-admin/firestore";
import { db } from "@/lib/firebase/admin";
import { amountDue, personFee, personKey, type FeeBase, type PersonOps } from "@/lib/domain/reception";
import { board, countsInTotals, payMeansArrived, people, stampState, type StampCardNow, type Board, type EventTotal, type OpsExpense, type OpsPayment, type OpsReg, type PayChoice } from "@/lib/domain/ops";
import type { PublicEvent } from "@/lib/domain/events";
import { ymd } from "@/lib/format";
import { getAccounting, listExpenses } from "@/lib/repo/accounting";
import { listRegs } from "@/lib/repo/reception";
import { adminCancelRegistration } from "@/lib/repo/registrations";
import { cardRef, prepareStampRevoke, settleVisitStamp } from "@/lib/repo/stamps";
import { isStampSport } from "@/lib/domain/stamps";
import { cardEnabledOf, cardStateOf } from "@/lib/domain/stampcard2";
import { adminAdjustPoints } from "@/lib/repo/stampadmin";

// 運営画面の読み書き。呼び出し側で requireOwner()(お金・スタンプ)か requireAdmin() を済ませること。
export type OpsError = "ok" | "not_found" | "invalid" | "closed" | "reception_paid" | "paid" | "not_manual" | "duplicate";

const validId = (id: string) => /^[A-Za-z0-9_-]{1,64}$/.test(id);
const ev = (id: string) => db().collection("events").doc(id);
const acct = (id: string) => db().collection("accounting").doc(id);
const closedSnap = (s: FirebaseFirestore.DocumentSnapshot) => s.exists && (s.data() as { closed?: boolean }).closed === true;
const auditIn = (tx: FirebaseFirestore.Transaction, eventId: string, by: string, action: string, detail: Record<string, unknown>) =>
  tx.set(ev(eventId).collection("audit").doc(), { at: Date.now(), by, action, ...detail });

async function payments(eventId: string): Promise<OpsPayment[]> {
  const snap = await ev(eventId).collection("payments").get(); // 件数の上限は付けない(合計が欠けないように)
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<OpsPayment, "id">) }));
}

export type EventBoard = Board & { closed: boolean; waiting: number; expenses: OpsExpense[]; stamped: string[]; stampCards: Record<string, StampCardNow> };
export async function loadBoard(eventId: string): Promise<EventBoard> {
  const [regs, pays, expenses, accounting, taps] = await Promise.all([listRegs(eventId), payments(eventId), listExpenses(eventId), getAccounting(eventId), ev(eventId).collection("stampTaps").get()]);
  const stampCards = await stampCardsNow(taps.docs);
  return {
    ...board(regs, pays, expenses), closed: accounting.closed, expenses: expenses.filter((e) => !e.voided),
    waiting: regs.filter((r) => r.status === "waitlisted" || r.status === "offered").reduce((n, r) => n + r.partySize, 0),
    stamped: taps.docs.map((d) => d.id), stampCards,
  };
}

// 付与した人のカードの、いまの状態。読めなくても運営画面は表示する(状態の行を出さないだけ)。
async function stampCardsNow(taps: FirebaseFirestore.QueryDocumentSnapshot[]): Promise<Record<string, StampCardNow>> {
  const list = taps.flatMap((d) => { const sport = d.data().sport; return isStampSport(sport) ? [{ id: d.id, sport, at: d.data().at }] : []; });
  if (!list.length) return {};
  try {
    const cards = await db().getAll(...list.map((t) => cardRef(t.id, t.sport)));
    return Object.fromEntries(list.map((t, i) => {
      const d = cards[i].data(), st = cardStateOf(d);
      return [t.id, { at: Number.isInteger(t.at) ? t.at as number : null, lap: st.lap, points: st.points, enabled: cardEnabledOf(d), exists: d !== undefined }];
    }));
  } catch { return {}; }
}

export async function loadTotals(events: PublicEvent[], now = Date.now()): Promise<EventTotal[]> {
  const today = ymd(new Date(now).toISOString()), out: EventTotal[] = [];
  for (let i = 0; i < events.length; i += 20) { // まとめて読みすぎない
    const rows = await Promise.all(events.slice(i, i + 20).map(async (e) => {
      const [regs, pays, expenses] = await Promise.all([listRegs(e.id), payments(e.id), listExpenses(e.id)]);
      const b = board(regs, pays, expenses);
      if (!countsInTotals({ status: e.status, startDay: ymd(e.startAt) }, today, b.receivedYen > 0 || b.expenseYen > 0)) return null;
      return { id: e.id, startAt: e.startAt, sport: e.sport, count: b.count, receivedYen: b.receivedYen, expenseYen: b.expenseYen, balanceYen: b.balanceYen, unpaidYen: b.unpaidYen };
    }));
    for (const r of rows) if (r) out.push(r);
  }
  return out.sort((a, b) => Date.parse(b.startAt) - Date.parse(a.startAt));
}

type Raw = OpsReg & { checkedIn?: boolean };
const reg = (id: string, d: FirebaseFirestore.DocumentData): Raw => ({
  id, nickname: d.nickname, members: d.members ?? [], partySize: d.partySize, status: d.status, feeYen: d.feeYen, paidYen: d.paidYen ?? 0,
  source: d.source ?? "web", createdAt: d.createdAt ?? 0, memberId: d.memberId ?? null, ops: d.ops,
});

export type PersonPatch = { choice?: PayChoice; host?: boolean; special?: boolean; feeYen?: number; name?: string; excluded?: boolean };

// 1人分の変更。申込・入金・会計確定を同じトランザクションで読むため、二重送信や同時操作でも入金は二重にならない
// (すでに同じ状態なら、何もしない)。支払い状況の現金/PayPayは、既存の入金(payments)に1件書き、未払いに戻すときは「取消」にする。
export async function updatePerson(eventId: string, regId: string, key: string, patch: PersonPatch, by: string): Promise<OpsError> {
  if (!validId(eventId) || !validId(regId)) return "not_found";
  if (patch.feeYen !== undefined && (!Number.isInteger(patch.feeYen) || patch.feeYen < 0 || patch.feeYen > 1_000_000)) return "invalid";
  if (patch.name !== undefined && (patch.name.length < 1 || patch.name.length > 30)) return "invalid";
  const regRef = ev(eventId).collection("registrations").doc(regId);
  let settle = false; // お金が変わったときだけ(主催者の操作)、自動スタンプを確定する
  const res = await db().runTransaction(async (tx): Promise<OpsError> => {
    settle = false;
    const [snap, closed, paySnap, evSnap] = await Promise.all([tx.get(regRef), tx.get(acct(eventId)), tx.get(ev(eventId).collection("payments")), tx.get(ev(eventId))]);
    if (!snap.exists) return "not_found";
    const r = reg(snap.id, snap.data()!);
    if (r.status !== "confirmed") return "not_found";
    const pays = paySnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<OpsPayment, "id">) }));
    const before = people([r], pays).find((p) => p.key === key);
    if (!before) return "not_found";
    const manual = r.source === "ops";

    const o: PersonOps = { ...r.ops?.[key] };
    if (patch.host !== undefined) o.host = patch.host;
    if (patch.special !== undefined) o.special = patch.special;
    if (patch.excluded !== undefined) o.excluded = patch.excluded;
    if (patch.feeYen !== undefined && patch.feeYen !== before.baseFeeYen) o.feeYen = patch.feeYen;
    const rename = patch.name !== undefined && patch.name !== before.name;
    if (rename && !manual) o.name = patch.name === before.appliedName ? undefined : patch.name; // 申込の名前は変えない
    const choice = patch.choice;
    if (choice !== undefined) o.exempt = choice === "exempt";

    const clean = Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== false)) as PersonOps;
    const ops = { ...r.ops, [key]: clean };
    const next: FeeBase = { ...r, ops };
    const fee = personFee(next, before.index);
    const moneyChanged = fee !== before.feeYen || patch.excluded !== undefined && patch.excluded !== before.excluded;

    // 支払いの変更を組み立てる
    const toVoid: OpsPayment[] = [];
    let add = 0;
    const own = pays.filter((p) => !p.voided && p.allocations.length === 1 && p.allocations[0].regId === r.id && p.allocations[0].person === key);
    if (choice === "unpaid" || choice === "exempt") {
      if (before.otherYen > 0) return "reception_paid"; // 受付画面の入金は、受付画面の入金履歴で取り消す
      toVoid.push(...own);
    } else if (choice === "cash" || choice === "paypay") {
      if (fee === 0) return "invalid";
      if (before.otherYen >= fee) return "reception_paid";
      const wrong = own.filter((p) => p.method !== choice);
      toVoid.push(...wrong);
      add = fee - before.otherYen - (before.ownYen - wrong.reduce((n, p) => n + p.amountYen, 0));
      if (add < 0) return "paid";
    }
    const voided = toVoid.reduce((n, p) => n + p.amountYen, 0);
    const ownAfter = before.ownYen - voided + add;
    if (patch.excluded === true && ownAfter + before.otherYen > 0) return "paid";
    if (ownAfter > fee) return "paid"; // 受け取った額より低くはできない
    const paidYen = r.paidYen - voided + add;
    if (amountDue(next) < paidYen) return "paid";
    if ((moneyChanged || toVoid.length || add) && closedSnap(closed)) return "closed";

    const nameChange = rename && manual;
    if (!toVoid.length && !add && !nameChange && JSON.stringify(ops[key]) === JSON.stringify(r.ops?.[key] ?? {})) return "ok";
    settle = fee !== before.feeYen || toVoid.length > 0 || add > 0;
    const now = Date.now();
    // 開催の時間内に支払いを受け取った会員は、受付済みにする(受付チェックがないと、スタンプの自動付与が動かないため)。
    // 入金が増えたときだけ(現金⇔PayPayの訂正では、来場とみなさない)。未払いに戻しても受付は取り消さない(受付画面で取り消せる)。
    const arrived = add > voided && !!r.memberId && snap.data()!.checkedIn !== true && evSnap.exists && payMeansArrived(evSnap.data() as { startAt: unknown; endAt: unknown }, now);
    // 入金が減った(未払いに戻した)ときは、支払い確認で付けたスタンプも戻す。現金⇔PayPayの訂正は、入金額が変わらないので対象外。
    const revoke = voided > add ? await prepareStampRevoke(tx, eventId, r.id, { ...snap.data()!, ops, paidYen }, by, now) : null;
    revoke?.();
    for (const p of toVoid) tx.update(ev(eventId).collection("payments").doc(p.id), { voided: true, voidReason: "運営画面で支払い状況を変更", voidedAt: now, voidedBy: by });
    if (add > 0) tx.create(ev(eventId).collection("payments").doc(), { at: now, by, amountYen: add, allocations: [{ regId: r.id, amountYen: add, person: key }], method: choice, voided: false });
    tx.update(regRef, { ops, paidYen, updatedAt: now, ...(arrived ? { checkedIn: true, checkedInAt: now, checkInVia: "ops" } : {}), ...(nameChange ? { nickname: patch.name, appliedName: patch.name } : {}) });
    auditIn(tx, eventId, by, "ops_person", { regId: r.id, person: before.index, choice: choice ?? null, feeYen: fee, added: add, voided, ...(arrived ? { checkedIn: true } : {}) });
    return "ok";
  });
  // 入金がそろった場合の自動スタンプ(受付済みのときだけ付く。冪等)。
  if (res === "ok" && settle) { try { await settleVisitStamp(eventId, regId, Date.now(), by); } catch { /* 次の操作で再試行 */ } }
  return res;
}

// 名前だけでの追加。申込(source=ops)を1件作るので、受付・会計・人数にそのまま反映される。
// 名前は公開の参加者一覧に出さない(publicHidden)。同じキー(フォームごと)の再送は1件。
export async function addManual(eventId: string, key: string, input: { name: string; feeYen: number | null; host: boolean; special: boolean; choice: PayChoice }, by: string): Promise<OpsError> {
  if (!validId(eventId) || !validId(key) || input.name.length < 1 || input.name.length > 30) return "invalid";
  if (input.feeYen !== null && (!Number.isInteger(input.feeYen) || input.feeYen < 0 || input.feeYen > 1_000_000)) return "invalid";
  const regRef = ev(eventId).collection("registrations").doc(`ops_${key}`.slice(0, 64));
  return db().runTransaction(async (tx): Promise<OpsError> => {
    const [e, dup, closed] = await Promise.all([tx.get(ev(eventId)), tx.get(regRef), tx.get(acct(eventId))]);
    if (!e.exists) return "not_found";
    if (dup.exists) return "ok";
    if (closedSnap(closed)) return "closed";
    const feeYen = input.feeYen ?? (e.data() as { feeYen: number }).feeYen;
    const o: PersonOps = { ...(input.host ? { host: true } : {}), ...(input.special ? { special: true } : {}), ...(input.choice === "exempt" ? { exempt: true } : {}) };
    const due = o.host || o.exempt ? 0 : feeYen;
    const paid = (input.choice === "cash" || input.choice === "paypay") ? due : 0;
    const now = Date.now();
    tx.create(regRef, {
      nickname: input.name, members: [], partySize: 1, status: "confirmed", feeYen, paidYen: paid, checkedIn: false, source: "ops",
      publicHidden: true, ops: { [personKey([], 0)]: o }, offerExpiresAt: null, createdAt: now, updatedAt: now, createdAtServer: FieldValue.serverTimestamp(),
    });
    if (paid > 0) tx.create(ev(eventId).collection("payments").doc(), { at: now, by, amountYen: paid, allocations: [{ regId: regRef.id, amountYen: paid, person: "rep" }], method: input.choice, voided: false });
    auditIn(tx, eventId, by, "ops_add", { regId: regRef.id, paid });
    return "ok";
  });
}

// 手動追加した人の削除(申込の取消として残す)。入金があるときは、先に未払いへ戻してもらう。
export async function deleteManual(eventId: string, regId: string, by: string): Promise<OpsError> {
  if (!validId(eventId) || !validId(regId)) return "not_found";
  const [s, a] = await Promise.all([ev(eventId).collection("registrations").doc(regId).get(), getAccounting(eventId)]);
  if (!s.exists) return "not_found";
  if ((s.data() as { source?: string }).source !== "ops") return "not_manual";
  if (a.closed) return "closed";
  const r = await adminCancelRegistration(eventId, regId, by);
  return r === "ok" || r === "paid" || r === "not_found" ? r : "invalid";
}

// この開催のスタンプ付与(主催者の手動付与と同じ処理)。stampTaps を作るので、受付の自動付与とも二重にならない。
export async function grantEventStamp(eventId: string, regId: string, by: string): Promise<OpsError> {
  if (!validId(eventId) || !validId(regId)) return "not_found";
  const [e, s] = await Promise.all([ev(eventId).get(), ev(eventId).collection("registrations").doc(regId).get()]);
  if (!e.exists || !s.exists) return "not_found";
  const r = reg(s.id, s.data()!), sport = String(e.data()!.sport);
  if (r.status !== "confirmed" || r.ops?.rep?.excluded) return "not_found";
  const st = stampState({ index: 0, memberId: r.memberId, kind: "app" }, sport, false);
  if (!st.can) return "invalid";
  const m = Number(e.data()!.stampMultiplier);
  const g = await adminAdjustPoints({ memberId: r.memberId!, sport, count: m === 2 || m === 3 ? m : 1, reason: "受付忘れ", note: "運営画面から付与", opId: `ops_${eventId}_${r.memberId}`.slice(0, 64), confirm: false, by, event: { eventId, regId } });
  return g.result === "needs_confirm" ? "invalid" : g.result;
}
