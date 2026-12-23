import "server-only";
import { db } from "@/lib/firebase/admin";
import { deletionBlock, eventSchema, type DeletionInfo, type EventInput, type PublicEvent, PUBLIC_STATUSES } from "@/lib/domain/events";
import { shouldNotifyNewEvent } from "@/lib/domain/push";
import { notifyNewEvents } from "@/lib/repo/push";
import { notifyEventChange } from "@/lib/repo/eventPush";
import { changedFields, classifyChange, type ChangeNotice } from "@/lib/domain/eventNotice";
import { RECONFIRM_STATUSES, needsReconfirm } from "@/lib/domain/registration";

// 通知の送信は、保存の応答を待たせすぎない(最大6秒)。超えた分は、送信が続いても待たない(履歴で確認できる)。
const notifyWithin = (p: Promise<void>) => Promise.race([p.catch(() => {}), new Promise<void>((r) => setTimeout(r, 6000).unref?.())]);
const col = () => db().collection("events");
const validId = (id: string) => /^[A-Za-z0-9_-]{1,64}$/.test(id);

// 以下は管理者専用。呼び出し側の Server Action / ページで requireAdmin() を済ませること。
export async function listAllEvents(): Promise<PublicEvent[]> {
  const snap = await col().orderBy("startAt", "desc").limit(300).get();
  const out: PublicEvent[] = [];
  for (const d of snap.docs) {
    const p = eventSchema.safeParse(d.data());
    if (p.success) out.push({ id: d.id, ...p.data });
  }
  return out;
}

export async function getEventAny(id: string): Promise<PublicEvent | null> {
  if (!validId(id)) return null;
  const d = await col().doc(id).get();
  const p = d.exists ? eventSchema.safeParse(d.data()) : null;
  return p?.success ? { id: d.id, ...p.data } : null;
}

export type HistoryRow = { at: number; by: string; action: string; changes: Record<string, { from: unknown; to: unknown }>; reconfirmRequested?: number };
export async function listHistory(id: string) {
  if (!validId(id)) return [];
  const snap = await col().doc(id).collection("history").orderBy("at", "desc").limit(50).get();
  return snap.docs.map((d) => d.data() as HistoryRow);
}

function diff(a: Partial<EventInput>, b: EventInput) {
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const k of Object.keys(b) as (keyof EventInput)[]) {
    if (a[k] !== b[k]) changes[k] = { from: a[k] ?? null, to: b[k] ?? null };
  }
  return changes;
}

// 作成(定期開催の複製を含む)。各イベントに作成履歴を残す。
export async function createEvents(inputs: EventInput[], by: string): Promise<string[]> {
  const batch = db().batch();
  const ids: string[] = [];
  const at = Date.now();
  const fresh: { id: string; sport: string; venue: string; startAt: string }[] = [];
  for (const input of inputs) {
    const ref = col().doc();
    ids.push(ref.id);
    // 公開で作った開催は、通知の判断済みの印を付ける(下の通知とは別に、のちの編集で再通知されないように)。
    const notify = shouldNotifyNewEvent({ prevStatus: null, nextStatus: input.status, pushNotifiedAt: null, everPublished: false, endAt: input.endAt, now: at });
    if (notify) fresh.push({ id: ref.id, sport: input.sport, venue: input.venue, startAt: input.startAt });
    batch.set(ref, notify || input.status === "published" ? { ...input, pushNotifiedAt: at } : input);
    batch.set(ref.collection("history").doc(), { at, by, action: "create", changes: {} });
  }
  await batch.commit();
  if (fresh.length > 0) await notifyWithin(notifyNewEvents(fresh, by)); // 失敗しても作成は成功のまま(中で記録のみ)
  return ids;
}

// 更新。変更前後の差分(料金・日時・状態など)を履歴に保存する。
// 開始日時が変わった場合(延期・日程変更)は、既存の申込を維持したまま、参加継続の意思確認(reconfirm)を求める。
// staff=副主催者の保存: 参加費・スタンプ倍率はいまの値のまま。作成後の競技も変えない(スタンプの付与先になるため)。参加費0円の開催を、非公開から公開側へは変えられない("needs_fee")。
export async function updateEvent(id: string, input: EventInput, by: string, { staff = false }: { staff?: boolean } = {}): Promise<"ok" | "not_found" | "needs_fee"> {
  if (!validId(id)) return "not_found";
  const ref = col().doc(id);
  let notify: { id: string; sport: string; venue: string; startAt: string } | null = null;
  let change: ChangeNotice | null = null;
  const r = await db().runTransaction(async (tx) => {
    change = null;
    notify = null; // トランザクションが再試行されても、判断は毎回やり直す
    const cur = await tx.get(ref);
    const p = cur.exists ? eventSchema.safeParse(cur.data()) : null;
    if (!p?.success) return "not_found" as const;
    if (staff) {
      input = { ...input, feeYen: p.data.feeYen, stampMultiplier: p.data.stampMultiplier, sport: p.data.sport };
      if (input.feeYen === 0 && !PUBLIC_STATUSES.includes(p.data.status) && PUBLIC_STATUSES.includes(input.status)) return "needs_fee" as const;
    }
    const changes = diff(p.data, input);
    if (Object.keys(changes).length === 0) return "ok" as const;
    const reschedule = needsReconfirm(p.data.startAt, input.startAt);
    const targets = reschedule ? (await tx.get(ref.collection("registrations"))).docs.filter((d) => RECONFIRM_STATUSES.includes((d.data() as { status: never }).status)) : [];
    // 通知の判断済みの印(スキーマには含まれないため、元の文書から引き継ぐ)。
    const prevNotified = (cur.data() as { pushNotifiedAt?: number }).pushNotifiedAt;
    const firstPublish = input.status === "published" && p.data.status !== "published" && !prevNotified;
    let stamp: number | undefined = prevNotified;
    if (firstPublish) {
      // 以前に一度でも公開されていたか(履歴)。調べられないときは安全側(通知しない)。
      let everPublished = true;
      try { everPublished = !(await tx.get(ref.collection("history").where("changes.status.from", "==", "published").limit(1))).empty; } catch { /* 通知しない */ }
      const now = Date.now();
      if (shouldNotifyNewEvent({ prevStatus: p.data.status, nextStatus: input.status, pushNotifiedAt: prevNotified, everPublished, endAt: input.endAt, now })) notify = { id, sport: input.sport, venue: input.venue, startAt: input.startAt };
      stamp = now; // 通知する・しないにかかわらず、この判断は一度きり(同時の保存でも、先に確定した方だけが通知する)
    }
    // 申込者に知らせる変更(中止・延期・再開・日時/会場)。番号は開催に残し、同じ変更では二度送らない(本人の画面の表示にも使う)。
    const prevNotice = (cur.data() as { changeNotice?: ChangeNotice }).changeNotice;
    const kind = classifyChange(p.data, input, Date.now());
    if (kind) change = { seq: (prevNotice?.seq ?? 0) + 1, at: Date.now(), kind, fields: changedFields(p.data, input) };
    const changeNotice = change ?? prevNotice;
    tx.set(ref, { ...input, ...(stamp ? { pushNotifiedAt: stamp } : {}), ...(changeNotice ? { changeNotice } : {}) });
    for (const d of targets) tx.update(d.ref, { reconfirm: true, updatedAt: Date.now() });
    tx.set(ref.collection("history").doc(), { at: Date.now(), by, action: changes.status ? "status" : "update", changes, ...(reschedule ? { reconfirmRequested: targets.length } : {}) });
    return "ok" as const;
  });
  if (r === "ok" && notify) await notifyWithin(notifyNewEvents([notify], by)); // 保存はすでに確定済み。通知の失敗は保存に影響しない
  const c = change as ChangeNotice | null;
  if (r === "ok" && c) await notifyWithin(notifyEventChange({ id, sport: input.sport, venue: input.venue, startAt: input.startAt }, c.kind, c.fields, c.seq));
  return r;
}

// ---- 削除(管理者専用。呼び出し側で requireAdmin() を済ませること) ----
export async function getDeletionInfo(id: string): Promise<DeletionInfo | null> {
  if (!validId(id)) return null;
  const ref = col().doc(id);
  if (!(await ref.get()).exists) return null;
  const n = async (q: FirebaseFirestore.Query) => (await q.count().get()).data().count;
  const [registrations, activeRegistrations, payments, expenses, acct] = await Promise.all([
    n(ref.collection("registrations")),
    n(ref.collection("registrations").where("status", "in", ["confirmed", "waitlisted", "offered"])),
    n(ref.collection("payments")), n(ref.collection("expenses")),
    db().collection("accounting").doc(id).get(),
  ]);
  return { registrations, activeRegistrations, payments, expenses, accountingClosed: acct.exists && (acct.data() as { closed?: boolean }).closed === true };
}

// 削除。申込・履歴などの下位データも消す。実行した記録(誰が・いつ・件数)は eventDeletions に残す。
export async function deleteEvent(id: string, by: string): Promise<"ok" | "not_found" | "blocked"> {
  const info = await getDeletionInfo(id);
  if (!info) return "not_found";
  if (deletionBlock(info)) return "blocked";
  const ref = col().doc(id);
  const cur = await ref.get();
  const d = cur.data() as { title?: string; startAt?: string };
  await db().collection("eventDeletions").doc(`${id}_${Date.now()}`).set({ eventId: id, title: d.title ?? "", startAt: d.startAt ?? "", by, at: Date.now(), registrations: info.registrations, activeRegistrations: info.activeRegistrations });
  await db().recursiveDelete(ref);
  await db().collection("accounting").doc(id).delete();
  return "ok";
}
