import "server-only";
import { db } from "@/lib/firebase/admin";
import { sendToTokens } from "@/lib/firebase/messaging";
import { MESSAGE_PUSH, couponUsePush, shouldNotifyMessage, signupPush } from "@/lib/domain/adminPush";
import { PUSH_BATCH, PUSH_MAX_DEVICES, isPushToken, shouldPrune } from "@/lib/domain/push";
import { hashSecret } from "@/lib/domain/registration";
import { sessionOwner, unverifiable, type SessionData } from "@/lib/repo/adminSessions";

// adminPushSubscriptions/{トークンのハッシュ}: { sessionId, token, updatedAt }。主催者の端末(会員向けの pushSubscriptions とは別)。
// sessionId は主催者ログイン(adminSessions のID)。ログアウト・期限切れ・パスワード変更の後は送らず、次の送信時に削除する。
// adminPushThrottle/{スレッドID}: { at }。同じスレッドの通知を間引くための記録。
// どちらもサーバー経由のみ(rules は全拒否)。登録・解除の呼び出し側は、主催者であることを確認してから呼ぶこと。
const subs = () => db().collection("adminPushSubscriptions");
const throttle = () => db().collection("adminPushThrottle");
type AdminSub = { sessionId: string; token: string; updatedAt: number };

export async function saveAdminSubscription(sessionToken: string, token: string, now = Date.now()): Promise<"ok" | "invalid"> {
  if (!isPushToken(token)) return "invalid";
  const id = hashSecret(token), sessionId = hashSecret(sessionToken);
  await subs().doc(id).set({ sessionId, token, updatedAt: now } satisfies AdminSub);
  // 1つのログイン(=1端末)につき1件。トークンが更新されたら、古い分を外す(二重に届かないように)。
  for (const d of (await subs().where("sessionId", "==", sessionId).get()).docs) if (d.id !== id) await d.ref.delete();
  return "ok";
}

// 通知の OFF。主催者宛ての登録は別の(更新後の)トークンのことがあるため、この端末のログインの分もまとめて消す。
export async function removeAdminSubscription(sessionToken: string, token: string): Promise<"ok" | "invalid"> {
  if (!isPushToken(token)) return "invalid";
  await subs().doc(hashSecret(token)).delete();
  for (const d of (await subs().where("sessionId", "==", hashSecret(sessionToken)).get()).docs) await d.ref.delete();
  return "ok";
}

// 読み取りのあとに再登録された端末を、巻き込んで消さない。
async function deleteIfUnchanged(id: string, read: AdminSub): Promise<void> {
  const ref = subs().doc(id);
  await db().runTransaction(async (tx) => {
    const s = await tx.get(ref);
    const d = s.data() as AdminSub | undefined;
    if (d && d.updatedAt === read.updatedAt && d.sessionId === read.sessionId) tx.delete(ref);
  });
}

// ログインが有効な端末だけを返し、無効になった登録は片付ける。
// ownerOnly: 全ての操作ができる主催者(role=owner。個人アカウント・共有パスワード)の端末だけ。許可メンバー(staff)は除く。
async function liveAdminSubscriptions(now: number, ownerOnly = false) {
  const live: (AdminSub & { id: string })[] = [];
  for (const d of (await subs().get()).docs) {
    const s = d.data() as AdminSub;
    const ses = await db().collection("adminSessions").doc(s.sessionId).get();
    const data = ses.data() as SessionData | undefined;
    // 確かめられないとき(読み取りの失敗・共有パスワード未設定)は、送らず、登録も消さない(一時的な障害で宛先を失わない)。
    const state = await (async () => { const o = await sessionOwner(data, now); return o ? (ownerOnly && o.role !== "owner" ? "skip" : "live") : data && (await unverifiable(data)) ? "unknown" : "dead"; })().catch(() => "unknown");
    if (state === "live") live.push({ id: d.id, ...s });
    else if (state === "dead") await deleteIfUnchanged(d.id, s); // skip(許可メンバー)は登録を残す
  }
  return live.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, Math.min(PUSH_MAX_DEVICES, PUSH_BATCH));
}

// 主催者がスレッドを読んだ・返信したら、次の投稿はすぐ知らせる。
export async function resetMessagePush(threadId: string): Promise<void> {
  await throttle().doc(threadId).delete().catch(() => {});
}

// 参加者の投稿を主催者の端末へ知らせる(最良努力)。失敗しても例外を投げない(投稿は成功のまま)。
export async function notifyAdminsOfMessage(threadId: string, now = Date.now()): Promise<void> {
  try {
    const targets = await liveAdminSubscriptions(now);
    if (targets.length === 0) return;
    const ref = throttle().doc(threadId);
    const claimed = await db().runTransaction(async (tx) => {
      const s = await tx.get(ref);
      if (!shouldNotifyMessage(s.exists ? (s.data() as { at: number }).at : undefined, now)) return false;
      tx.set(ref, { at: now, expireAt: new Date(now + 24 * 3600e3) });
      return true;
    });
    if (!claimed) return;
    let sent = false;
    try {
      const outcomes = await sendToTokens(targets.map((s) => s.token), { ...MESSAGE_PUSH });
      sent = outcomes.some((o) => o.ok); // 掃除が失敗しても、届いた事実は変えない
      for (const [i, s] of targets.entries()) {
        if (shouldPrune(outcomes[i]?.code)) await deleteIfUnchanged(s.id, s);
      }
    } finally {
      // 1台にも届かなければ、次の投稿でもう一度知らせる。消すのは自分が作った記録だけ。
      if (!sent) await db().runTransaction(async (tx) => { const s = await tx.get(ref); if (s.data()?.at === now) tx.delete(ref); });
    }
  } catch (e) {
    console.error("admin message push failed", (e as { code?: string }).code ?? "unknown"); // 内容・トークンは記録しない
  }
}

// 参加申込を主催者の端末へ知らせる(最良努力・間引きなし)。申込の保存が確定した後に呼ぶ。失敗しても例外を投げない。
// 宛先は新着メッセージと同じ(有効な主催者ログインの端末すべて。副主催者のログインも含む)。
export async function notifyAdminsOfSignup(ev: { id: string; startAt: string; sport: string }, nickname: string, partySize: number, waitlisted: boolean, now = Date.now()): Promise<void> {
  try {
    const targets = await liveAdminSubscriptions(now);
    if (targets.length === 0) return;
    const outcomes = await sendToTokens(targets.map((s) => s.token), { ...signupPush(ev, nickname, partySize, waitlisted) });
    for (const [i, s] of targets.entries()) if (shouldPrune(outcomes[i]?.code)) await deleteIfUnchanged(s.id, s);
  } catch (e) {
    console.error("admin signup push failed", (e as { code?: string }).code ?? "unknown"); // 内容・トークンは記録しない
  }
}

// 参加者がクーポンを使ったことを主催者の端末へ知らせる(最良努力・間引きなし)。宛先は主催者本人(role=owner)の端末だけ。許可メンバー(金額を見せない決め)には送らない。失敗しても例外を投げない。
// 1枚につき1通: 呼び出し側は、使用が確定した(active → used に変わった)ときだけ呼ぶ。この遷移は1枚につき1回しか成功しない。
export async function notifyAdminsOfCouponUse(nickname: string, coupon: { kind: "discount" | "free"; yen: number }, usedAt: number): Promise<void> {
  try {
    const targets = await liveAdminSubscriptions(Date.now(), true); // 宛先の有効期限は送る時点で判定する(usedAt は本文用)
    if (targets.length === 0) return;
    const outcomes = await sendToTokens(targets.map((s) => s.token), { ...couponUsePush(nickname, coupon, usedAt) });
    for (const [i, s] of targets.entries()) if (shouldPrune(outcomes[i]?.code)) await deleteIfUnchanged(s.id, s);
  } catch (e) {
    console.error("admin coupon push failed", (e as { code?: string }).code ?? "unknown"); // 内容・トークンは記録しない
  }
}

// 申込の応答を待たせすぎない(最大6秒)。クーポン使用の通知でも同じ。
export const notifySignupWithin = (p: Promise<void>) => Promise.race([p.catch(() => {}), new Promise<void>((r) => setTimeout(r, 6000).unref?.())]);
