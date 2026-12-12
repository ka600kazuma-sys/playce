import { z } from "zod";

// 参加者と主催者のメッセージ(スレッド単位)。参加者はログイン不要で、送信時に発行される専用URL(トークン)でスレッドを開く。
export const THREAD_STATUS = ["open", "inprogress", "done"] as const;
export type ThreadStatus = (typeof THREAD_STATUS)[number];
export const THREAD_STATUS_LABEL: Record<ThreadStatus, string> = { open: "未対応", inprogress: "対応中", done: "対応完了" };

export const MAX_BODY = 1000;
export const MAX_POSTS = 200; // 1スレッドの投稿数の上限(荒らし対策)

const body = z.string().trim().min(1, "メッセージを入力してください").max(MAX_BODY, `メッセージは${MAX_BODY}文字以内で入力してください`);
export const newThreadSchema = z.object({
  nickname: z.string().trim().min(1, "ニックネームを入力してください").max(30, "ニックネームは30文字以内で入力してください"),
  body,
  eventId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
});
export const postBodySchema = z.object({ body });
export type NewThread = z.infer<typeof newThreadSchema>;

export type Post = { id: string; at: number; from: "participant" | "organizer"; body: string };
export type ThreadView = {
  id: string; nickname: string; eventId: string | null; eventTitle: string | null; status: ThreadStatus;
  createdAt: number; updatedAt: number; unreadByAdmin: boolean; unreadByParticipant: boolean; lastFrom: "participant" | "organizer"; postCount: number;
  lastSnippet?: string; // 最新の投稿の冒頭。管理画面の一覧だけに使う(参加者向けの応答には含めない)。古いスレッドにはない
};

// 投稿後のスレッド状態。参加者の投稿で「対応完了」は「未対応」に戻る。主催者の返信で「未対応」は「対応中」になる。
export function nextStatusAfterPost(from: "participant" | "organizer", cur: ThreadStatus): ThreadStatus {
  if (from === "participant") return cur === "done" ? "open" : cur;
  return cur === "open" ? "inprogress" : cur;
}

// ---- 一覧の冒頭表示(管理画面専用) ----
export const SNIPPET_LEN = 40;
export function makeSnippet(body: string, max = SNIPPET_LEN): string {
  const flat = body.replace(/\s+/g, " ").trim();
  const chars = Array.from(flat);
  return chars.length > max ? chars.slice(0, max).join("") + "…" : flat;
}

// ---- ヘッダーのメッセージ入口のバッジ ----
// 管理者セッションがあれば「未対応のスレッド数」、なければ自分の(Cookieの)スレッドのうち返信が未読の数。
// 他人の件数は返さない。ログインなし・Cookieなしは0。
export type BadgeKind = "admin" | "member";
export type Badge = { kind: BadgeKind; count: number; href: string };
export const BADGE_MAX_COOKIES = 10;
export function computeBadge(input: { isAdmin: boolean; adminOpenCount: number; ownThreads: { unreadByParticipant?: boolean }[] }): Badge {
  if (input.isAdmin) return { kind: "admin", count: Math.max(0, Math.floor(input.adminOpenCount) || 0), href: "/admin/messages" };
  return { kind: "member", count: input.ownThreads.filter((t) => t.unreadByParticipant === true).length, href: "/contact" };
}
export const badgeLabel = (b: Badge) => (b.kind === "admin" ? "メッセージ(未対応)" : "主催者への連絡") + (b.count > 0 ? `・${b.count}件` : "");
