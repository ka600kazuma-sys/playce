import { amountDue, type FeeBase } from "@/lib/domain/reception";
import "server-only";
import { db } from "@/lib/firebase/admin";
import { eventSchema, type PublicEvent } from "@/lib/domain/events";
import { CHECKIN_BEFORE_MS, TAG_GUEST_SOURCE, TAG_SOURCE, checkinPhase, rankForCheckin, sameNick, verifyOldTagToken } from "@/lib/domain/checkin";
import { GUEST_SOURCE } from "@/lib/domain/guest";
import { hashSecret } from "@/lib/domain/registration";
import { isStampSport } from "@/lib/domain/stamps";
import { cardEnabledOf } from "@/lib/domain/stampcard2";
import { listPublicEvents } from "@/lib/repo/events";
import { formSecret } from "@/lib/repo/formtoken";
import { cardRef, settleVisitStamp, tapRef, validId } from "@/lib/repo/stamps";

// タグかざし受付。参加記録は、既存の events/{id}/registrations(受付・会計・参加者一覧と共有)。
// 受付ON/OFF: events/{id}/settings/checkin { enabled }(イベント本体は編集のたびに丸ごと保存されるため、別の文書に置く。無ければON)。
// 会員IDは、必ずログインのセッションから渡す。guestToken は、この端末の Cookie にだけある乱数(DBにはハッシュを含むIDだけ)。
export type Who = { memberId: string } | { guestToken: string | null };

const evRef = (id: string) => db().collection("events").doc(id);
const regsRef = (id: string) => evRef(id).collection("registrations");
const settingRef = (id: string) => evRef(id).collection("settings").doc("checkin");
const isLive = (s: unknown) => s === "confirmed" || s === "offered" || s === "waitlisted";
export const tagGuestRegId = (eventId: string, token: string) => hashSecret(`tag-guest|${eventId}|${token}`);
// この端末でニックネームのみの受付をした記録: この端末から作った申込(ID)か、この端末で受付したWeb申込(checkinDevice)。
const isDeviceRecord = (deviceId: string) => (d: FirebaseFirestore.QueryDocumentSnapshot) => d.id === deviceId || d.data().checkinDevice === deviceId;
async function deviceRecord(eventId: string, token: string) {
  const id = tagGuestRegId(eventId, token);
  const byId = await regsRef(eventId).doc(id).get();
  if (byId.exists) return byId.data()!;
  return (await regsRef(eventId).where("checkinDevice", "==", id).get()).docs[0]?.data() ?? null;
}

export async function getCheckinEnabled(eventId: string): Promise<boolean> {
  if (!validId(eventId)) return false;
  return (await settingRef(eventId).get()).data()?.enabled !== false;
}
// 主催者専用(呼び出し側で requireAdmin() を済ませること)。
export async function setCheckinEnabled(eventId: string, enabled: boolean, by: string): Promise<"ok" | "not_found"> {
  if (!validId(eventId) || !(await evRef(eventId).get()).exists) return "not_found";
  const batch = db().batch();
  batch.set(settingRef(eventId), { enabled, updatedAt: Date.now(), updatedBy: by });
  batch.set(evRef(eventId).collection("audit").doc(), { at: Date.now(), by, action: enabled ? "checkin_on" : "checkin_off" });
  await batch.commit();
  return "ok";
}

export type Board = {
  open: PublicEvent[];        // いま受け付けているイベント(受付時間内・受付ON)
  stopped: boolean;           // 受付時間内だが、主催者がOFFにしたイベントだけがある
  next: PublicEvent | null;   // 次に受け付けるイベント
};
export async function checkinBoard(now = Date.now()): Promise<Board> {
  const published = (await listPublicEvents()).filter((e) => e.status === "published");
  const inTime = published.filter((e) => checkinPhase(e, now) !== null);
  const on = await Promise.all(inTime.map((e) => getCheckinEnabled(e.id)));
  const open = inTime.filter((_, i) => on[i]);
  const next = published.find((e) => new Date(e.startAt).getTime() - CHECKIN_BEFORE_MS > now) ?? null; // listPublicEvents は開始順
  return { open, stopped: open.length === 0 && inTime.length > 0, next };
}

// 受け付ける対象のイベントを1つ選ぶ(本人の申込があるものを優先)。画面と受付の処理で同じ関数を使う。
export async function pickEvent(open: PublicEvent[], who: Who, sport: string | null, now = Date.now()): Promise<PublicEvent | null> {
  const mine = new Set<string>();
  await Promise.all(open.map(async (e) => {
    if ("memberId" in who) {
      const s = await regsRef(e.id).where("memberId", "==", who.memberId).get();
      if (s.docs.some((d) => isLive(d.data().status))) mine.add(e.id);
    } else if (who.guestToken && (await deviceRecord(e.id, who.guestToken))) mine.add(e.id);
  }));
  return rankForCheckin(open, now, mine, sport)[0] ?? null;
}

export type StampState = "awarded" | "off" | "free" | "unsupported" | "pending" | "guest";
export type CheckinState = { checkedIn: boolean; nickname: string; stamp: StampState };
// 画面の表示用。URLの値は信用せず、保存されている状態から作る。
export async function checkinState(event: PublicEvent, who: Who): Promise<CheckinState> {
  const none: CheckinState = { checkedIn: false, nickname: "", stamp: "guest" };
  if (!("memberId" in who)) {
    if (!who.guestToken) return none;
    const d = await deviceRecord(event.id, who.guestToken);
    return d && d.status === "confirmed" && d.checkedIn === true ? { checkedIn: true, nickname: String(d.nickname), stamp: "guest" } : none;
  }
  const s = await regsRef(event.id).where("memberId", "==", who.memberId).get();
  const d = s.docs.map((x) => x.data()).find((x) => x.status === "confirmed" && x.checkedIn === true);
  if (!d) return none;
  const base = { checkedIn: true, nickname: String(d.nickname) };
  if (!isStampSport(event.sport)) return { ...base, stamp: "unsupported" };
  const [tap, card] = await Promise.all([tapRef(event.id, who.memberId).get(), cardRef(who.memberId, event.sport).get()]);
  if (tap.exists) return { ...base, stamp: "awarded" };
  if (!(amountDue(d as FeeBase) > 0)) return { ...base, stamp: "free" };
  return { ...base, stamp: cardEnabledOf(card.data()) ? "pending" : "off" };
}

export type CheckinResult =
  | "ok" | "already"
  | "closed"        // 受付時間外・受付OFF・非公開
  | "full"          // 定員(会員は主催者の承認待ちに入る)
  | "waiting"       // キャンセル待ち
  | "removed"       // 主催者が取り消した参加
  | "samename"      // 同じニックネームの参加がある(ニックネームのみの場合)
  | "reserved"      // 同じニックネームの複数人のWeb予約がある(主催者が受付する)
  | "accounting"    // 会計確定後は、新しい参加を追加しない
  | "invalid";

// トランザクションの中で、受け付けてよいかを必ず確かめ直す(時間・公開・ON/OFF)。
async function openEvent(tx: FirebaseFirestore.Transaction, eventId: string, now: number) {
  const [ev, setting] = await Promise.all([tx.get(evRef(eventId)), tx.get(settingRef(eventId))]);
  const p = eventSchema.safeParse(ev.data());
  return p.success && p.data.status === "published" && setting.data()?.enabled !== false && checkinPhase(p.data, now) ? p.data : null;
}
const activeCount = (docs: FirebaseFirestore.QueryDocumentSnapshot[]) => docs.filter((d) => d.data().status === "confirmed" || d.data().status === "offered").reduce((n, d) => n + (d.data().partySize ?? 1), 0);
// tagCheckedAt は、本人がかざした印。会員なら、支払いを待たずにスタンプを付ける(settleVisitStamp)。
const arrived = (now: number) => ({ checkedIn: true, checkedInAt: now, checkInVia: "tag", tagCheckedAt: now, updatedAt: now });
const audit = (tx: FirebaseFirestore.Transaction, eventId: string, by: string, action: string, regId: string | null, now: number) =>
  tx.set(evRef(eventId).collection("audit").doc(), { at: now, by, action, regId, via: "tag" });
// 同じニックネームの、まだ受付していないWeb申込(アプリ未連携)。1件に決まるときだけ、その人の申込とみなす。
const webReservation = (docs: FirebaseFirestore.QueryDocumentSnapshot[], nickname: string) => {
  const hit = docs.filter((d) => { const x = d.data(); return x.source === GUEST_SOURCE && !x.memberId && x.status === "confirmed" && x.checkedIn !== true && sameNick(String(x.nickname), nickname); });
  return hit.length === 1 ? hit[0] : null;
};

// 会員の受付。申込があれば受付済みにし、なければ当日参加として作る。何度呼んでも1件。成功時は、支払いを待たずにスタンプを付ける。
// claim: 「この端末でさっき受け付けた分は自分」と、本人が登録画面で示した場合。指定がなければ、ニックネームが同じ記録だけを引き継ぐ(端末を借りた別の人の記録を取らない)。
export async function checkInMember(memberId: string, eventId: string, guestToken: string | null, now = Date.now(), { claim = false }: { claim?: boolean } = {}): Promise<CheckinResult> {
  if (!validId(memberId) || !validId(eventId)) return "invalid";
  let regId: string | null = null;
  const result = await db().runTransaction(async (tx): Promise<CheckinResult> => {
    regId = null;
    const e = await openEvent(tx, eventId, now);
    if (!e) return "closed";
    const by = `member:${memberId}`;
    const [mem, all, acct, req] = await Promise.all([
      tx.get(db().collection("members").doc(memberId)), tx.get(regsRef(eventId)),
      tx.get(db().collection("accounting").doc(eventId)), tx.get(evRef(eventId).collection("walkinRequests").doc(memberId)),
    ]);
    if (!mem.exists) return "invalid";
    const nickname = String(mem.data()!.nickname);
    const mine = all.docs.filter((d) => d.data().memberId === memberId);
    // この端末で「ニックネームのみ」で参加したあとに登録した人は、その記録を会員の参加に切り替える(2件にしない)。
    const own = guestToken ? all.docs.find(isDeviceRecord(tagGuestRegId(eventId, guestToken))) : undefined;
    const ownIsMine = !!own && !own.data().memberId && (claim || sameNick(String(own.data().nickname), nickname));
    const confirmed = mine.find((d) => d.data().status === "confirmed");
    if (confirmed) {
      regId = confirmed.id;
      if (confirmed.data().checkedIn === true) {
        tx.update(confirmed.ref, { tagCheckedAt: now }); // 先に主催者が受付していた人も、かざせばスタンプの対象
        return "already";
      }
      tx.update(confirmed.ref, arrived(now));
      audit(tx, eventId, by, "checkin", confirmed.id, now);
      return "ok";
    }
    if (mine.some((d) => isLive(d.data().status))) return "waiting";
    if (mine.some((d) => d.data().cancelledBy === "admin")) return "removed";
    if (ownIsMine && own.data().cancelledBy === "admin") return "removed";
    if (ownIsMine && own.data().status === "confirmed") {
      const web = own.data().source === GUEST_SOURCE;
      if (web && own.data().partySize !== 1) return "reserved";
      // 受付が取り消されていた場合も、かざしたので受付済みに戻す(画面が「未受付」のままにならないように)。
      tx.update(own.ref, { ...(own.data().checkedIn === true ? {} : arrived(now)), memberId, nickname, updatedAt: now, ...(web ? { link: { state: "linked", memberId, linkedAt: now } } : { source: TAG_SOURCE }) });
      audit(tx, eventId, by, "checkin_link", own.id, now);
      regId = own.id;
      return "ok";
    }
    const web = webReservation(all.docs, nickname);
    if (web && web.data().partySize !== 1) return "reserved";
    if (web) {
      tx.update(web.ref, { ...arrived(now), memberId, link: { state: "linked", memberId, linkedAt: now } });
      audit(tx, eventId, by, "checkin_link", web.id, now);
      regId = web.id;
      return "ok";
    }
    if (acct.data()?.closed === true) return "accounting";
    if (e.capacity !== null && activeCount(all.docs) + 1 > e.capacity) {
      // 定員は、受付QRと同じく主催者の承認にする(受付画面の「承認待ちの当日参加」)。
      if (!req.exists) tx.create(req.ref, { memberId, at: now, reason: "full", status: "pending", via: "tag" });
      return "full";
    }
    const ref = regsRef(eventId).doc(`tag_${memberId}`);
    tx.set(ref, { // 本人が取り消した記録が同じIDに残っていれば、置き換える
      nickname, members: [], partySize: 1, status: "confirmed", feeYen: e.feeYen, paidYen: 0, source: TAG_SOURCE, memberId,
      offerExpiresAt: null, createdAt: now, ...arrived(now),
    });
    audit(tx, eventId, by, "walkin_tag", ref.id, now);
    regId = ref.id;
    return "ok";
  });
  if ((result === "ok" || result === "already") && regId) {
    try { await settleVisitStamp(eventId, regId, now); } catch { /* もう一度かざすか、受付画面を開いた時点で確定する(冪等) */ }
  }
  return result;
}

// ニックネームだけの受付(スタンプは付かない)。同じ端末(guestToken)は何度でも1件。
export async function checkInGuest(eventId: string, nickname: string, guestToken: string, now = Date.now()): Promise<CheckinResult> {
  if (!validId(eventId) || !guestToken) return "invalid";
  return db().runTransaction(async (tx): Promise<CheckinResult> => {
    const e = await openEvent(tx, eventId, now);
    if (!e) return "closed";
    const [all, acct] = await Promise.all([tx.get(regsRef(eventId)), tx.get(db().collection("accounting").doc(eventId))]);
    const id = tagGuestRegId(eventId, guestToken);
    const own = all.docs.find(isDeviceRecord(id));
    if (own) {
      if (own.data().status !== "confirmed") return "removed";
      if (own.data().checkedIn === true) return "already";
      tx.update(own.ref, arrived(now)); // 主催者が受付を取り消したあとに、もう一度かざした
      audit(tx, eventId, "guest", "checkin", own.id, now);
      return "ok";
    }
    const web = webReservation(all.docs, nickname);
    if (web && web.data().partySize !== 1) return "reserved";
    if (web) {
      tx.update(web.ref, { ...arrived(now), checkinDevice: id });
      audit(tx, eventId, "guest", "checkin", web.id, now);
      return "ok";
    }
    if (all.docs.some((d) => isLive(d.data().status) && sameNick(String(d.data().nickname), nickname))) return "samename";
    if (acct.data()?.closed === true) return "accounting";
    if (e.capacity !== null && activeCount(all.docs) + 1 > e.capacity) return "full";
    tx.create(regsRef(eventId).doc(id), {
      nickname, members: [], partySize: 1, status: "confirmed", feeYen: e.feeYen, paidYen: 0, source: TAG_GUEST_SOURCE,
      offerExpiresAt: null, createdAt: now, ...arrived(now),
    });
    audit(tx, eventId, "guest", "walkin_tag_guest", id, now);
    return "ok";
  });
}

// 書き込み済みの会場タグ(/stamp/t/...)の署名を確かめる。版は、廃止前に保存した stampTags/{競技}(無ければ1)。
export async function verifyOldTag(sport: string, token: string): Promise<boolean> {
  if (!isStampSport(sport)) return false;
  const v = (await db().collection("stampTags").doc(sport).get()).data()?.version;
  return verifyOldTagToken(formSecret(), sport, Number.isInteger(v) && v >= 1 ? (v as number) : 1, token);
}