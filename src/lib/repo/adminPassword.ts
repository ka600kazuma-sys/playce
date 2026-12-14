import "server-only";
import { db } from "@/lib/firebase/admin";
import { fingerprint, isPasswordHashFormat, resolveAdminPasswordHash } from "@/lib/domain/password";
import { hashSecret, isTokenShape } from "@/lib/domain/registration";

// 主催者パスワードのハッシュの置き場所。
// 管理画面(/admin/password)で変更した分は Firestore の adminSettings/password にハッシュだけを保存し、そちらを優先する。
// 無ければ初期分(環境変数 ADMIN_PASSWORD_HASH、Secret Manager 由来)を使う。変更前は従来と全く同じ挙動。
// Firestore の読み取り自体が失敗したときは、環境変数へ戻さず例外を投げる(fail-closed)。
// セッションの検証・発行も Firestore 依存のため、戻してもログインは維持できず、旧パスワードが一時的に復活する危険だけが残る。
// 緊急復旧: adminSettings/password を削除すれば初期分に戻る(docs/access-control.md)。
const ref = () => db().collection("adminSettings").doc("password");
const sessions = () => db().collection("adminSessions");

// いま有効な主催者パスワードのハッシュ。未設定なら空文字(誰もログインできない)。
export async function effectiveAdminPasswordHash(): Promise<string> {
  const snap = await ref().get();
  const stored = snap.exists ? (snap.data() as { hash?: unknown }).hash : undefined;
  if (snap.exists && !isPasswordHashFormat(stored)) console.error("adminSettings/password の形式が不正なため、環境変数のハッシュを使います");
  return resolveAdminPasswordHash(stored, process.env.ADMIN_PASSWORD_HASH ?? "");
}

// 最後に管理画面で変更した日時(表示用)。未変更・取得失敗は null。
export async function adminPasswordUpdatedAt(): Promise<number | null> {
  try {
    const snap = await ref().get();
    const at = snap.exists ? (snap.data() as { updatedAt?: unknown }).updatedAt : undefined;
    return typeof at === "number" ? at : null;
  } catch {
    return null;
  }
}

// パスワード変更の保存。呼び出し側で主催者セッションの確認と入力検証を済ませること。
// 新ハッシュの保存と、変更した本人のセッションの版(pwv)更新を同じトランザクションで行い、本人は再ログインなしで使い続けられる。
// 他のセッションは削除する(版が合わないだけでも弾かれるが、消しておくと初期分へ戻す復旧操作でも復活しない)。
// 本人のセッションが見つからない・期限切れなら、パスワードも変更しない。
export async function changeAdminPassword(newHash: string, currentSessionToken: string, now = Date.now()): Promise<void> {
  if (!isPasswordHashFormat(newHash)) throw new Error("invalid hash format");
  if (!isTokenShape(currentSessionToken)) throw new Error("invalid session");
  const currentId = hashSecret(currentSessionToken);
  await db().runTransaction(async (tx) => {
    const ses = await tx.get(sessions().doc(currentId));
    const d = ses.exists ? (ses.data() as { expiresAt: number; pwv: string }) : undefined;
    if (!d || d.expiresAt <= now) throw new Error("session not found");
    tx.set(ref(), { hash: newHash, updatedAt: now });
    tx.update(sessions().doc(currentId), { pwv: fingerprint(newHash) });
  });
  // 他の端末のセッションを消す。失敗しても版の不一致で弾かれるため、変更自体は成功として扱う。
  try {
    const others = (await sessions().get()).docs.filter((d) => d.id !== currentId);
    for (let i = 0; i < others.length; i += 400) {
      const batch = db().batch();
      for (const d of others.slice(i, i + 400)) batch.delete(d.ref);
      await batch.commit();
    }
  } catch (e) {
    console.error("旧セッションの削除に失敗しました", e instanceof Error ? e.message : e);
  }
}
