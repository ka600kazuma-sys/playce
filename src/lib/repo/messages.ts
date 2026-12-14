import "server-only";
import { db } from "@/lib/firebase/admin";
import { notifyAdminsOfMessage, resetMessagePush } from "@/lib/repo/adminPush";
import { hashSecret, isTokenShape, newToken } from "@/lib/domain/registration";
import { BADGE_MAX_COOKIES, MAX_POSTS, computeBadge, makeSnippet, nextStatusAfterPost, type Badge, type NewThread, type Post, type ThreadStatus, type ThreadView } from "@/lib/domain/messages";

// 参加者向けはトークン(ハッシュ化してドキュメントIDに使う)でのみ参照する。管理者向けは呼び出し側で requireAdmin() を済ませること。
const col = () => db().collection("messages");
// 通知の送信は、投稿の応答を待たせすぎない(最大6秒)。
const notifyWithin = (p: Promise<void>) => Promise.race([p.catch(() => {}), new Promise<void>((r) => setTimeout(r, 6000).unref?.())]);
const validId = (id: string) => /^[a-f0-9]{64}$/.test(id);
type Raw = Omit<ThreadView, "id" | "postCount"> & { postCount?: number };
const toView = (id: string, d: Raw): ThreadView => ({ ...d, id, postCount: d.postCount ?? 0 });
// 参加者向けには、管理画面用の冒頭(lastSnippet)を渡さない。
const toParticipantView = (id: string, d: Raw): ThreadView => { const { lastSnippet: _omit, ...rest } = d; void _omit; return toView(id, rest); };

export async function createThread(input: NewThread, eventTitle: string | null): Promise<{ token: string }> {
  const { token, hash } = newToken();
  const now = Date.now();
  const ref = col().doc(hash);
  const batch = db().batch();
  batch.create(ref, {
    nickname: input.nickname, eventId: input.eventId ?? null, eventTitle, status: "open", createdAt: now, updatedAt: now,
    unreadByAdmin: true, unreadByParticipant: false, lastFrom: "participant", postCount: 1, lastSnippet: makeSnippet(input.body),
  });
  batch.create(ref.collection("posts").doc(), { at: now, from: "participant", body: input.body });
  await batch.commit();
  await notifyWithin(notifyAdminsOfMessage(hash)); // 保存は確定済み。通知の失敗は送信に影響しない
  return { token };
}

async function readPosts(ref: FirebaseFirestore.DocumentReference): Promise<Post[]> {
  const snap = await ref.collection("posts").orderBy("at").limit(MAX_POSTS).get();
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Post, "id">) }));
}

// 参加者がトークンでスレッドを開く(返信の既読化つき)。
export async function getThreadByToken(token: string): Promise<{ thread: ThreadView; posts: Post[] } | null> {
  if (!isTokenShape(token)) return null;
  const ref = col().doc(hashSecret(token));
  const s = await ref.get();
  if (!s.exists) return null;
  const d = s.data() as Raw;
  if (d.unreadByParticipant) await ref.update({ unreadByParticipant: false });
  return { thread: toParticipantView(s.id, { ...d, unreadByParticipant: false }), posts: await readPosts(ref) };
}

export type PostResult = "ok" | "not_found" | "full";
async function addPost(ref: FirebaseFirestore.DocumentReference, from: "participant" | "organizer", body: string): Promise<PostResult> {
  return db().runTransaction(async (tx): Promise<PostResult> => {
    const s = await tx.get(ref);
    if (!s.exists) return "not_found";
    const d = s.data() as Raw;
    if ((d.postCount ?? 0) >= MAX_POSTS) return "full";
    const now = Date.now();
    tx.create(ref.collection("posts").doc(), { at: now, from, body });
    tx.update(ref, {
      updatedAt: now, lastFrom: from, lastSnippet: makeSnippet(body), postCount: (d.postCount ?? 0) + 1, status: nextStatusAfterPost(from, d.status),
      ...(from === "participant" ? { unreadByAdmin: true } : { unreadByParticipant: true }),
    });
    return "ok";
  });
}
export async function addParticipantPost(token: string, body: string): Promise<PostResult> {
  if (!isTokenShape(token)) return "not_found";
  const id = hashSecret(token);
  const r = await addPost(col().doc(id), "participant", body);
  if (r === "ok") await notifyWithin(notifyAdminsOfMessage(id));
  return r;
}

// ---- 管理者専用 ----
export async function listThreads(): Promise<ThreadView[]> {
  const snap = await col().orderBy("updatedAt", "desc").limit(200).get();
  return snap.docs.map((d) => toView(d.id, d.data() as Raw));
}
export async function unreadCount(): Promise<number> {
  const snap = await col().where("unreadByAdmin", "==", true).count().get();
  return snap.data().count;
}
// 管理者がスレッドを開く(既読化)。
export async function openThreadAsAdmin(id: string): Promise<{ thread: ThreadView; posts: Post[] } | null> {
  if (!validId(id)) return null;
  const ref = col().doc(id);
  const s = await ref.get();
  if (!s.exists) return null;
  const d = s.data() as Raw;
  if (d.unreadByAdmin) { await ref.update({ unreadByAdmin: false }); await resetMessagePush(id); }
  return { thread: toView(s.id, { ...d, unreadByAdmin: false }), posts: await readPosts(ref) };
}
export async function addOrganizerPost(id: string, body: string): Promise<PostResult> {
  if (!validId(id)) return "not_found";
  const r = await addPost(col().doc(id), "organizer", body);
  if (r === "ok") await resetMessagePush(id);
  return r;
}
export async function setThreadStatus(id: string, status: ThreadStatus): Promise<"ok" | "not_found"> {
  if (!validId(id)) return "not_found";
  const ref = col().doc(id);
  const s = await ref.get();
  if (!s.exists) return "not_found";
  await ref.update({ status, updatedAt: Date.now() });
  return "ok";
}

// 参加者の一覧表示用(既読化せず、投稿本文も読まない)。
export async function getThreadSummary(token: string): Promise<ThreadView | null> {
  if (!isTokenShape(token)) return null;
  const s = await col().doc(hashSecret(token)).get();
  return s.exists ? toParticipantView(s.id, s.data() as Raw) : null;
}

// ---- ヘッダーのバッジ用(本人のブラウザ/セッションにだけ返す。呼び出し側は no-store) ----
export async function unhandledCount(): Promise<number> {
  const snap = await col().where("status", "==", "open").count().get();
  return snap.data().count;
}
export async function badgeFor(isAdmin: boolean, cookieTokens: string[]): Promise<Badge> {
  if (isAdmin) return computeBadge({ isAdmin: true, adminOpenCount: await unhandledCount().catch(() => 0), ownThreads: [] });
  const tokens = cookieTokens.filter(isTokenShape).slice(0, BADGE_MAX_COOKIES);
  if (tokens.length === 0) return computeBadge({ isAdmin: false, adminOpenCount: 0, ownThreads: [] });
  // 1回の読み取りで、返信の未読フラグだけを取る(本文は読まない)
  const refs = tokens.map((t) => col().doc(hashSecret(t)));
  const snaps = await db().getAll(...refs, { fieldMask: ["unreadByParticipant"] });
  return computeBadge({ isAdmin: false, adminOpenCount: 0, ownThreads: snaps.filter((s) => s.exists).map((s) => ({ unreadByParticipant: s.get("unreadByParticipant") === true })) });
}
