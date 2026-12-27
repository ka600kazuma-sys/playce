import "server-only";
import { db } from "@/lib/firebase/admin";
import { sendToTokens } from "@/lib/firebase/messaging";
import { fingerprint } from "@/lib/domain/password";
import { hashSecret } from "@/lib/domain/registration";
import { PUSH_DEFAULT_URL, PUSH_MAX_DEVICES, applicantIds, chunk, newEventMessage, isPushToken, isUpcomingTarget, pushMessageProblem, resolveRecipients, shouldPrune, type PushMessage, type PushTarget, type SubscriptionRow } from "@/lib/domain/push";
import { listPublicEvents } from "@/lib/repo/events";

// pushSubscriptions/{トークンのハッシュ}: { memberId, sessionId, token, createdAt, updatedAt }。1会員で複数端末。
// sessionId は登録した端末のログイン(memberSessions のID)。そのログインが無効になった端末には送らない。
// pushSends/{送信ID}: 送信の記録。クライアントからの直接アクセスは rules で全面拒否のまま。
// 管理用の関数(listPushTargets 以降)は、呼び出し側で requireAdmin() を済ませること。
const subs = () => db().collection("pushSubscriptions");
const sends = () => db().collection("pushSends");
type Sub = { memberId: string; sessionId: string; token: string; createdAt: number; updatedAt: number };

// memberId と sessionToken は、呼び出し側がサーバーのセッションから取得した値を渡す(画面からの値は使わない)。
export async function saveSubscription(memberId: string, sessionToken: string, token: string, previous?: string, now = Date.now()): Promise<"ok" | "invalid"> {
  if (!isPushToken(token)) return "invalid";
  const ref = subs().doc(hashSecret(token)), s = await ref.get();
  const cur = s.exists ? (s.data() as Sub) : null;
  // 同じ端末で別の会員が登録した場合は、持ち主を入れ替える(前の会員には、この端末へ届かなくなる)。
  await ref.set({ memberId, sessionId: hashSecret(sessionToken), token, createdAt: cur?.memberId === memberId ? cur.createdAt : now, updatedAt: now } satisfies Sub);
  if (previous && previous !== token) await removeSubscription(memberId, previous); // トークンが更新されたら、古い分を外す
  const mine = (await subs().where("memberId", "==", memberId).get()).docs;
  if (mine.length > PUSH_MAX_DEVICES) {
    const old = [...mine].sort((a, b) => (b.data() as Sub).updatedAt - (a.data() as Sub).updatedAt).slice(PUSH_MAX_DEVICES);
    for (const d of old) await d.ref.delete();
  }
  return "ok";
}

// 本人の購読だけを消す。他人の購読・存在しない購読は、何もせず同じ結果を返す。
export async function removeSubscription(memberId: string, token: string): Promise<"ok" | "invalid"> {
  if (!isPushToken(token)) return "invalid";
  const ref = subs().doc(hashSecret(token));
  await db().runTransaction(async (tx) => {
    const s = await tx.get(ref);
    if (s.exists && (s.data() as Sub).memberId === memberId) tx.delete(ref);
  });
  return "ok";
}

// ---- 管理者専用 ----
export async function listPushTargets(now = Date.now()) {
  return (await listPublicEvents()).filter((e) => isUpcomingTarget(e, now));
}

// 読み取りのあとに再登録された購読を、巻き込んで消さない(読んだ時点から更新されていなければ消す)。
async function deleteIfUnchanged(id: string, updatedAt: number): Promise<boolean> {
  const ref = subs().doc(id);
  return db().runTransaction(async (tx) => {
    const s = await tx.get(ref);
    if (!s.exists || (s.data() as Sub).updatedAt !== updatedAt) return false;
    tx.delete(ref);
    return true;
  });
}

async function loadSubscriptions(now: number): Promise<SubscriptionRow[]> {
  const list = (await subs().get()).docs.map((d) => ({ id: d.id, ...(d.data() as Sub) }));
  if (list.length === 0) return [];
  const sessionIds = [...new Set(list.map((s) => s.sessionId))], memberIds = [...new Set(list.map((s) => s.memberId))];
  const sessions = new Map<string, { memberId: string; expiresAt: number; pwv?: string }>(), hashes = new Map<string, string | undefined>();
  for (const part of chunk(sessionIds)) for (const s of await db().getAll(...part.map((i) => db().collection("memberSessions").doc(i)))) if (s.exists) sessions.set(s.id, s.data() as { memberId: string; expiresAt: number; pwv?: string });
  for (const part of chunk(memberIds)) for (const m of await db().getAll(...part.map((i) => db().collection("members").doc(i)))) if (m.exists) hashes.set(m.id, (m.data() as { passwordHash?: string }).passwordHash);
  return list.map((s) => {
    const ses = sessions.get(s.sessionId), ph = hashes.get(s.memberId);
    // ログインの有効条件は、getMemberBySession と同じ。
    const live = !!ses && ses.memberId === s.memberId && ses.expiresAt > now && hashes.has(s.memberId) && !(ses.pwv && ph && ses.pwv !== fingerprint(ph));
    return { id: s.id, memberId: s.memberId, token: s.token, updatedAt: s.updatedAt, live };
  });
}

async function audienceMemberIds(target: PushTarget): Promise<string[] | null> {
  if (target.type === "all") return null;
  const snap = await db().collection("events").doc(target.eventId).collection("registrations").get();
  return applicantIds(snap.docs.map((d) => d.data() as { memberId?: string; status: string }));
}

// 宛先の決定。開催宛ては、今後の公開開催だけ(それ以外は null)。
export async function resolveAudience(target: PushTarget, now = Date.now(), members?: string[]) {
  let eventTitle: string | null = null;
  if (target.type === "event") {
    const ev = (await listPushTargets(now)).find((e) => e.id === target.eventId);
    if (!ev) return null;
    eventTitle = ev.title;
  }
  const [rows, all] = await Promise.all([loadSubscriptions(now), audienceMemberIds(target)]);
  const only = members ? members.filter((m) => !all || all.includes(m)) : all; // 指定があれば、宛先の中の、その人たちだけ
  return { ...resolveRecipients(rows, only), eventTitle };
}

export type SendResult = { result: "ok"; targetCount: number; successCount: number; failureCount: number } | { result: "invalid" | "no_event" | "duplicate" | "empty" };

// sendId は送信画面ごとに発行する冪等性キー。二度押し・再送で、同じ通知を2回送らない。
export async function sendPush(input: PushMessage & { sendId: string; target: PushTarget; by: string; url?: string; auto?: string; only?: string[] }, now = Date.now()): Promise<SendResult> {
  if (!/^[A-Za-z0-9-]{16,64}$/.test(input.sendId) || pushMessageProblem(input)) return { result: "invalid" };
  const audience = await resolveAudience(input.target, now, input.only);
  if (!audience) return { result: "no_event" };
  const { targets, stale, members, eventTitle } = audience;
  for (const s of stale) await deleteIfUnchanged(s.id, s.updatedAt); // ログアウト・引き継ぎ・削除済みの端末の購読は、ここで片付ける
  if (targets.length === 0) return { result: "empty" };
  const title = input.title.trim(), body = input.body.trim();
  const url = input.url && /^\/(?!\/)[A-Za-z0-9/_-]*$/.test(input.url) ? input.url : PUSH_DEFAULT_URL; // 同じサイト内の道筋だけ
  const ref = sends().doc(input.sendId);
  const fresh = await db().runTransaction(async (tx) => {
    const old = await tx.get(ref);
    // 前日リマインドは、1台にも届かなかった記録なら送り直せる。
    const retry = input.auto === "reminder" && old.data()?.status === "done" && old.data()?.successCount === 0;
    if (old.exists && !retry) return false;
    const record = { at: now, by: input.by, title, body, auto: input.auto ?? null, targetType: input.target.type, eventId: input.target.type === "event" ? input.target.eventId : null, eventTitle, memberCount: members, targetCount: targets.length, successCount: 0, failureCount: 0, prunedCount: 0, errorCodes: [], status: "sending" };
    if (retry) tx.set(ref, record); else tx.create(ref, record); // 新規は create(同時実行でも1件)
    return true;
  });
  if (!fresh) return { result: "duplicate" };

  let successCount = 0, failureCount = 0, prunedCount = 0;
  const errorCodes = new Set<string>();
  for (const part of chunk(targets)) {
    let outcomes;
    try { outcomes = await sendToTokens(part.map((s) => s.token), { title, body, url }); }
    catch (e) { console.error("push send error", (e as { code?: string }).code ?? "unknown"); outcomes = part.map(() => ({ ok: false, code: (e as { code?: string }).code ?? "unknown" })); }
    for (const [i, s] of part.entries()) {
      const o = outcomes[i];
      if (o?.ok) { successCount++; continue; }
      failureCount++;
      errorCodes.add(o?.code ?? "unknown"); // 原因の確認用。トークンは記録しない
      if (shouldPrune(o?.code) && (await deleteIfUnchanged(s.id, s.updatedAt).catch(() => false))) prunedCount++;
    }
    // 途中で止まっても、ここまでの件数が履歴に残るよう、バッチごとに保存する。
    await ref.update({ successCount, failureCount, prunedCount, errorCodes: [...errorCodes].slice(0, 5) }).catch(() => {});
  }
  await ref.update({ successCount, failureCount, prunedCount, errorCodes: [...errorCodes].slice(0, 5), status: "done" }); // 失敗したら「送信中」のまま残り、履歴で完了を確認できないと分かる
  return { result: "ok", targetCount: targets.length, successCount, failureCount };
}

export type PushSendRecord = { id: string; at: number; auto?: string | null; title: string; body: string; targetType: "all" | "event"; eventId: string | null; eventTitle: string | null; memberCount: number; targetCount: number; successCount: number; failureCount: number; errorCodes: string[]; status: "sending" | "done" };
export async function listPushSends(): Promise<PushSendRecord[]> {
  const snap = await sends().orderBy("at", "desc").limit(30).get();
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PushSendRecord, "id">) }));
}

// 新しい開催の自動通知(最良努力)。呼び出し側(開催の保存)は、失敗しても保存を失敗させないこと。
// 送信IDを開催から決めるため、同じ開催では二重に送られない(sendPush の冪等性)。履歴には auto: "new-event" が残る。
export async function notifyNewEvents(events: { id: string; sport: string; venue: string; startAt: string }[], by: string): Promise<void> {
  const m = newEventMessage(events);
  if (!m) return;
  const key = [...events.map((e) => e.id)].sort().join(",");
  const sendId = `auto-ev-${hashSecret(key).slice(0, 32)}`;
  try { await sendPush({ sendId, target: { type: "all" }, title: m.title, body: m.body, url: m.url, by, auto: "new-event" }); }
  catch (e) { console.error("new event push failed", (e as { code?: string }).code ?? "unknown"); } // 内容・トークンは記録しない
}
