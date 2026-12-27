import "server-only";
import { FieldValue } from "firebase-admin/firestore";
import { db } from "@/lib/firebase/admin";
import { notifyAdminsOfSignup, notifySignupWithin } from "@/lib/repo/adminPush";
import { notifyPromoted, pushWithin } from "@/lib/repo/eventPush";
import type { ChangeNotice } from "@/lib/domain/eventNotice";
import { eventSchema, type EventInput } from "@/lib/domain/events";
import { rebalance, rebalanceFor, type RegRow, type RegStatus } from "@/lib/domain/registration";
import {
  GUEST_SOURCE, UNLINKED, deriveGuestToken, guestAvailability, guestIdemHash, guestRegId, isGuestTokenShape, planGuestReservation,
  type Availability, type GuestRow,
} from "@/lib/domain/guest";
import type { HeardFrom } from "@/lib/domain/attribution";

const regs = (eventId: string) => db().collection("events").doc(eventId).collection("registrations");
const validId = (id: string) => /^[A-Za-z0-9_-]{1,64}$/.test(id);
type Doc = { members?: string[]; status: RegStatus; partySize: number; createdAt: number; offerExpiresAt: number | null; reservationNo?: string; idemHash?: string; nickname?: string; source?: string; feeYen?: number };
const toGuestRow = (id: string, d: Doc): GuestRow => ({ id, status: d.status, partySize: d.partySize, reservationNo: d.reservationNo, idemHash: d.idemHash, nickname: d.nickname, members: d.members });
const toRow = (id: string, d: Doc): RegRow => ({ id, status: d.status, partySize: d.partySize, createdAt: d.createdAt, offerExpiresAt: d.offerExpiresAt ?? null });

export type ReserveResult =
  | { ok: true; token: string; reservationNo: string; replay: boolean }
  | { ok: false; code: "not_found" | "closed" | "full" | "idem_conflict" | "already_cancelled" };

// 予約。定員・締切の最終確認と作成を、同じトランザクションで行う(画面の空き表示は信用しない)。
// 同時申込: Firestore は、読んだ申込一覧が他の書き込みで変わるとトランザクションを自動で再試行するため、最後の1枠は1件にだけ入る。
// 冪等性: 予約IDを(秘密鍵, イベント, 冪等キー)から決まるトークンのハッシュにし、tx.create の一意制約で「同じ要求=1件」にする。再送は同じリンクを返す。
export async function reserveGuest(eventId: string, nickname: string, key: string, secret: string, members: string[] = [], heardFrom: HeardFrom | null = null): Promise<ReserveResult> {
  if (!validId(eventId) || !secret) return { ok: false, code: "not_found" };
  const token = deriveGuestToken(secret, eventId, key);
  const regId = guestRegId(token);
  const idemHash = guestIdemHash(eventId, key);
  const now = new Date();
  let created: EventInput | null = null;
  const promoted: string[] = [];
  const res = await db().runTransaction(async (tx): Promise<ReserveResult> => {
    promoted.length = 0;
    created = null; // トランザクションの再試行に備える
    const evSnap = await tx.get(db().collection("events").doc(eventId));
    const parsed = evSnap.exists ? eventSchema.safeParse(evSnap.data()) : null;
    const event: EventInput | null = parsed?.success ? parsed.data : null;
    const snap = await tx.get(regs(eventId));
    const docs = snap.docs.map((d) => ({ id: d.id, d: d.data() as Doc }));
    const plan = planGuestReservation({ event, rows: docs.map(({ id, d }) => toGuestRow(id, d)), regId, idemHash, nickname, members, now });
    if (plan.kind === "existing") return { ok: true, token, reservationNo: docs.find((x) => x.id === plan.id)!.d.reservationNo ?? "", replay: true };
    if (plan.kind !== "create") return { ok: false, code: plan.kind };
    const nowMs = Date.now();
    // 期限切れの繰上げ提示を整理(既存の申込と同じ処理)
    const patches = rebalance(event!.capacity, docs.map(({ id, d }) => toRow(id, d)), new Date(event!.startAt), now);
    for (const [id, p] of patches) { tx.update(regs(eventId).doc(id), { ...p, updatedAt: nowMs }); if (p.status === "offered") promoted.push(id); }
    tx.create(regs(eventId).doc(regId), {
      nickname, members, partySize: 1 + members.length, status: "confirmed",
      feeYen: event!.feeYen, // 申込時の料金を維持する
      checkedIn: false, paidYen: 0, offerExpiresAt: null,
      source: GUEST_SOURCE, reservationNo: plan.reservationNo, tokenHash: regId, idemHash, link: UNLINKED,
      // publicHidden は付けない: ゲストもニックネームで参加者一覧に表示する(ユーザー決定)。主催者が受付画面で隠すことは従来どおりできる。
      createdAt: nowMs, updatedAt: nowMs, consentAt: nowMs,
      ...(heardFrom ? { heardFrom } : {}), // 任意の回答。未回答は項目を作らない(不明)
    });
    created = event;
    return { ok: true, token, reservationNo: plan.reservationNo, replay: false };
  });
  const ev = created as EventInput | null;
  if (res.ok && !res.replay && ev) await notifySignupWithin(notifyAdminsOfSignup({ id: eventId, startAt: ev.startAt, sport: ev.sport }, nickname, 1 + members.length, false)); // 再送(同じ申込)では通知しない。通知の失敗は申込に影響しない
  if (res.ok) await pushWithin(notifyPromoted(eventId, promoted));
  return res;
}

export type GuestReservation = {
  status: RegStatus; nickname: string; members: string[]; partySize: number; reservationNo: string; feeYen: number; canCancel: boolean; received: boolean; // received: タグかざし受付が済んでいる
  createdAt: number; event: { id: string; title: string; startAt: string; endAt: string; venue: string; status: string; notice: ChangeNotice | null };
};

// トークンで予約を見る。ゲスト予約でない・存在しない・トークン不正は、区別せず null。
export async function getGuestReservation(eventId: string, token: string): Promise<GuestReservation | null> {
  if (!validId(eventId) || !isGuestTokenShape(token)) return null;
  const [reg, ev] = await Promise.all([regs(eventId).doc(guestRegId(token)).get(), db().collection("events").doc(eventId).get()]);
  const parsed = eventSchema.safeParse(ev.data());
  const d = reg.data() as (Doc & { nickname: string }) | undefined;
  if (!d || d.source !== GUEST_SOURCE || !parsed.success) return null;
  const e = parsed.data;
  const received = (d as { checkedIn?: boolean }).checkedIn === true && !!(d as { tagCheckedAt?: number }).tagCheckedAt;
  return {
    status: d.status, nickname: d.nickname, members: d.members ?? [], partySize: d.partySize ?? 1, reservationNo: d.reservationNo ?? "", feeYen: d.feeYen ?? e.feeYen,
    createdAt: d.createdAt ?? 0, received, canCancel: e.status !== "cancelled" && !received && (d.status === "confirmed" || d.status === "offered") && new Date(e.startAt) > new Date(),
    event: { id: eventId, title: e.title, startAt: e.startAt, endAt: e.endAt, venue: e.venue, status: e.status, notice: (ev.data() as { changeNotice?: ChangeNotice }).changeNotice ?? null },
  };
}

export type GuestCancelResult = "ok" | "not_found" | "closed" | "already_cancelled";

// キャンセル。状態を cancelled にして時刻を残し(削除しない)、枠を解放する。空いた枠には、既存の規則でキャンセル待ちを繰り上げる。
export async function cancelGuestReservation(eventId: string, token: string): Promise<GuestCancelResult> {
  if (!validId(eventId) || !isGuestTokenShape(token)) return "not_found";
  const ref = regs(eventId).doc(guestRegId(token));
  const now = new Date();
  const promoted: string[] = [];
  const res = await db().runTransaction(async (tx): Promise<GuestCancelResult> => {
    promoted.length = 0;
    const evSnap = await tx.get(db().collection("events").doc(eventId));
    const parsed = evSnap.exists ? eventSchema.safeParse(evSnap.data()) : null;
    const mine = await tx.get(ref);
    const cur = mine.data() as Doc | undefined;
    if (!parsed?.success || !cur || cur.source !== GUEST_SOURCE) return "not_found";
    if (cur.status === "cancelled" || cur.status === "expired") return "already_cancelled";
    if (new Date(parsed.data.startAt) <= now) return "closed";
    if ((cur as { checkedIn?: boolean }).checkedIn === true && (cur as { tagCheckedAt?: number }).tagCheckedAt) return "closed"; // かざして受付したあとは、主催者が取り消す
    const snap = await tx.get(regs(eventId));
    const rows = snap.docs.map((d) => toRow(d.id, d.data() as Doc));
    tx.update(ref, { status: "cancelled", offerExpiresAt: null, updatedAt: Date.now(), cancelledAt: FieldValue.serverTimestamp(), cancelledBy: "guest" });
    const after = rows.map((r) => (r.id === ref.id ? { ...r, status: "cancelled" as const } : r));
    for (const [id, p] of rebalanceFor(parsed.data.status, parsed.data.capacity, after, new Date(parsed.data.startAt), now)) { tx.update(regs(eventId).doc(id), { ...p, updatedAt: Date.now() }); if (p.status === "offered") promoted.push(id); }
    return "ok";
  });
  await pushWithin(notifyPromoted(eventId, promoted));
  return res;
}

// 公開ページ用の空き状況(件数は出さず、受付中/満員/締切だけ)。
export async function getGuestAvailability(event: EventInput & { id: string }): Promise<Availability> {
  if (event.status !== "published" || new Date(event.startAt) <= new Date()) return "closed";
  const snap = await regs(event.id).get();
  return guestAvailability(event, snap.docs.map((d) => toGuestRow(d.id, d.data() as Doc)), new Date());
}
