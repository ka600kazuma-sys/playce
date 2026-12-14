import "server-only";
import { db } from "@/lib/firebase/admin";
import type { AdminRole } from "@/lib/domain/adminAccount";

// 主催者の操作履歴。adminAudit/{ID}: { at, actor, role, category, text }。サーバー経由のみ(rules は全拒否)。
// 追記のみ(アプリに変更・削除の処理を置かない)。パスワード・トークン・メッセージ本文は書かない。
export const AUDIT_CATEGORIES = {
  login: "ログイン", account: "管理者アカウント", stamp: "スタンプ・クーポン", money: "支払い・会計",
  entry: "参加者・受付", event: "イベント", message: "メッセージ・通知", setting: "会場・試合・その他",
} as const;
export type AuditCategory = keyof typeof AUDIT_CATEGORIES;
export type AuditEntry = { id: string; at: number; actor: string; role: AdminRole | null; category: AuditCategory; text: string };
// 実行者。主催者アカウントは役割つき。システム・参加者などは名前だけ。
export type Actor = string | { name: string; role: AdminRole };

const col = () => db().collection("adminAudit");
export const auditRef = (id?: string) => (id ? col().doc(id) : col().doc());
export const auditEntry = (actor: Actor, category: AuditCategory, text: string, at = Date.now()) =>
  ({ at, actor: typeof actor === "string" ? actor : actor.name, role: typeof actor === "string" ? null : actor.role, category, text: text.slice(0, 300) });

// 最良努力の記録。失敗しても、遅くても(3秒)、本来の操作は続ける。id を指定すると、同じ操作の再送は1件になる。
export async function record(actor: Actor, category: AuditCategory, text: string | (() => Promise<string>), id?: string): Promise<void> {
  const write = (async () => {
    await auditRef(id).create(auditEntry(actor, category, typeof text === "function" ? await text() : text));
  })().catch((e: { code?: unknown }) => {
    if (e?.code !== 6) console.error("admin audit failed", category, String(e?.code ?? "unknown")); // 6 = すでにある(再送)
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([write, new Promise<void>((r) => { timer = setTimeout(r, 3000); })]);
  clearTimeout(timer);
}

// 新しい順。before より前を、limit 件。
export async function listAudit(before?: number, limit = 500): Promise<AuditEntry[]> {
  const q = before ? col().where("at", "<", before) : col();
  const snap = await q.orderBy("at", "desc").limit(limit).get();
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AuditEntry, "id">) }));
}

// ---- 記録の文面に使う名前。取得できなくても記録は残す。 ----
const field = async (path: string[], name: string, fallback: string) => {
  try {
    if (path.some((p) => !p || p.includes("/"))) return fallback;
    let ref = db().collection(path[0]).doc(path[1]);
    for (let i = 2; i < path.length; i += 2) ref = ref.collection(path[i]).doc(path[i + 1]);
    const v = (await ref.get()).data()?.[name];
    return typeof v === "string" || typeof v === "number" ? String(v) : fallback;
  } catch {
    return fallback;
  }
};
export const eventName = async (eventId: string) => `イベント「${await field(["events", eventId], "title", "不明")}」`;
export const regName = async (eventId: string, regId: string) => `${await field(["events", eventId, "registrations", regId], "nickname", "不明")}さん`;
export const memberName = async (memberId: string) => `${await field(["members", memberId], "nickname", "不明")}さん`;
export const threadName = async (threadId: string) => `${await field(["messages", threadId], "nickname", "不明")}さん`;
export const paymentYen = async (eventId: string, paymentId: string) => `${await field(["events", eventId, "payments", paymentId], "amountYen", "?")}円`;
export const couponName = async (couponId: string) => {
  const kind = await field(["coupons", couponId], "kind", "");
  return kind === "free" ? "無料クーポン" : kind === "discount" ? `${await field(["coupons", couponId], "yen", "?")}円引きクーポン` : "クーポン";
};
export const couponIssuedAt = (couponId: string) => field(["coupons", couponId], "issuedAt", "");
export const venueName = (venueId: string) => field(["venues", venueId], "name", "不明");
