import "server-only";
import { db } from "@/lib/firebase/admin";
import { hashSecret } from "@/lib/domain/registration";
import { eventSchema } from "@/lib/domain/events";
import { changeMessage, promotedMessage, reminderMessage, startsTomorrow, type ChangeKind } from "@/lib/domain/eventNotice";
import { listPublicEvents } from "@/lib/repo/events";
import { sendPush, type SendResult } from "@/lib/repo/push";

// 申込者向けの自動通知(中止・延期・変更・繰上げ・前日)。どれも最良努力で、失敗しても元の操作は失敗させない。
// 二重送信の防止: 送信IDを内容から決める(sendPush は、同じ送信IDを1回しか送らない)。通知をONにした会員の端末だけに届く。
const BY = "自動";
const sendId = (kind: string, key: string) => `auto-${kind}-${hashSecret(key).slice(0, 32)}`;
const failed = (what: string) => (e: unknown) => { console.error(`${what} push failed`, (e as { code?: string }).code ?? "unknown"); }; // 内容・トークンは記録しない
export const pushWithin = (p: Promise<unknown>) => Promise.race([p.then(() => {}, () => {}), new Promise<void>((r) => setTimeout(r, 6000).unref?.())]);

type Ev = { id: string; sport: string; venue: string; startAt: string };

// seq は、開催の保存と同じトランザクションで増やす番号(同じ変更は1回だけ、別の変更はもう一度知らせる)。
export async function notifyEventChange(e: Ev, kind: ChangeKind, fields: string[], seq: number): Promise<void> {
  try { await sendPush({ sendId: sendId("chg", `${e.id}|${kind}|${seq}`), target: { type: "event", eventId: e.id }, ...changeMessage(kind, fields, e), by: BY, auto: "event-change" }); }
  catch (x) { failed("event change")(x); }
}

// キャンセル待ちから繰り上がった人へ。申込の保存が確定した後に呼ぶ。
export async function notifyPromoted(eventId: string, regIds: string[]): Promise<void> {
  if (regIds.length === 0) return;
  try {
    const ref = db().collection("events").doc(eventId);
    const ev = eventSchema.safeParse((await ref.get()).data());
    if (!ev.success || ev.data.status !== "published") return;
    for (const regId of regIds) {
      try {
        const r = (await ref.collection("registrations").doc(regId).get()).data() as { status?: string; memberId?: string; offerExpiresAt?: number } | undefined;
        if (r?.status !== "offered" || !r.memberId) continue; // アカウントのない申込には届かない
        await sendPush({ sendId: sendId("off", `${eventId}|${regId}|${r.offerExpiresAt}`), target: { type: "event", eventId }, only: [r.memberId], ...promotedMessage({ id: eventId, ...ev.data }), by: BY, auto: "promotion" });
      } catch (x) { failed("promotion")(x); } // 1人の失敗で、残りの人への通知を止めない
    }
  } catch (x) { failed("promotion")(x); }
}

// 前日リマインド。翌日(日本時間)の公開中の開催の、参加確定の会員へ1回だけ。何度呼んでも二重に送らない(開催日が変われば、改めて送る)。
export async function sendDayBeforeReminders(now = Date.now()): Promise<{ events: number; sent: number; failed: number }> {
  const due = (await listPublicEvents()).filter((e) => e.status === "published" && startsTomorrow(e.startAt, now));
  let sent = 0, errors = 0;
  for (const e of due) {
    try {
      const regs = (await db().collection("events").doc(e.id).collection("registrations").where("status", "==", "confirmed").get()).docs;
      const only = [...new Set(regs.map((d) => (d.data() as { memberId?: string }).memberId).filter((m): m is string => !!m))];
      const r: SendResult = await sendPush({ sendId: sendId("rem", `${e.id}|${e.startAt.slice(0, 10)}`), target: { type: "event", eventId: e.id }, only, ...reminderMessage(e), by: BY, auto: "reminder" }, now);
      if (r.result === "ok") { sent += r.successCount; if (r.successCount === 0) errors++; } // 1台にも届かなければ失敗(次の実行で送り直せる)
    } catch (x) { errors++; failed("reminder")(x); }
  }
  return { events: due.length, sent, failed: errors };
}
