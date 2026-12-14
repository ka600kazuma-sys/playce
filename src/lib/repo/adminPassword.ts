import "server-only";
import { db } from "@/lib/firebase/admin";
import { auditEntry, auditRef, type Actor } from "@/lib/repo/adminAudit";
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
// 共有パスワードでのログインの停止状態(adminSettings/auth)。
export const authSettingRef = () => db().collection("adminSettings").doc("auth");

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

const currentHash = (stored: unknown) => resolveAdminPasswordHash(stored, process.env.ADMIN_PASSWORD_HASH ?? "");

export type SessionVersion = { pwv: string; createdAt: number };
// 画面側の確認のあとで状況が変わっていないかを、保存と同じトランザクションで確かめる(パスワードの変更・停止・無効化との競合対策)。
export async function sessionStillCurrent(tx: FirebaseFirestore.Transaction, accountId: string | null | undefined, s: SessionVersion): Promise<boolean> {
  if (accountId) {
    const a = (await tx.get(db().collection("adminAccounts").doc(accountId))).data();
    return a?.active === true && fingerprint(a.passwordHash) === s.pwv;
  }
  const [auth, pw] = await Promise.all([tx.get(authSettingRef()), tx.get(ref())]);
  const a = auth.data();
  return a?.legacyDisabled !== true && s.createdAt > (a?.stoppedAt ?? -1) && fingerprint(currentHash(pw.data()?.hash)) === s.pwv;
}

// 共有パスワードの変更の保存。呼び出し側で、全ての操作ができる人の確認と入力検証を済ませること。
// 共有パスワードでのログインを停止中は、変更しない。新ハッシュの保存と操作履歴は同じトランザクション。
// 変更した本人が共有パスワードのセッションなら版(pwv)を更新して、再ログインなしで使い続けられる。
// ほかの共有パスワードのセッションは削除する(版が合わないだけでも弾かれるが、消しておくと初期分へ戻す復旧操作でも復活しない)。
// 個人アカウント・許可メンバーのセッションは、書き換えも削除もしない。
// 本人のセッションが見つからない・期限切れなら、パスワードも変更しない。
export async function changeAdminPassword(newHash: string, currentSessionToken: string, actor: Actor & { ses?: { pwv: string } }, now = Date.now()): Promise<void> {
  if (!isPasswordHashFormat(newHash)) throw new Error("invalid hash format");
  if (!isTokenShape(currentSessionToken)) throw new Error("invalid session");
  const currentId = hashSecret(currentSessionToken);
  type Ses = SessionVersion & { expiresAt: number; accountId?: string; memberId?: string };
  const shared = (s: Ses) => !s.accountId && !s.memberId;
  await db().runTransaction(async (tx) => {
    const [ses, auth] = await Promise.all([tx.get(sessions().doc(currentId)), tx.get(authSettingRef())]);
    const d = ses.exists ? (ses.data() as Ses) : undefined;
    if (!d || d.expiresAt <= now || d.memberId) throw new Error("session not found");
    // 認証したあとで版が変わった(同じ端末から先に変更した)場合は、上書きしない。
    if (actor.ses && actor.ses.pwv !== d.pwv) throw new Error("session changed");
    if (auth.data()?.legacyDisabled === true) throw new Error("shared password login is stopped");
    if (!(await sessionStillCurrent(tx, d.accountId, d))) throw new Error("session is no longer valid");
    tx.set(ref(), { hash: newHash, updatedAt: now });
    if (shared(d)) tx.update(sessions().doc(currentId), { pwv: fingerprint(newHash) });
    tx.create(auditRef(), auditEntry(actor, "account", "共有パスワードを変更", now));
  });
  // 他の端末のセッションを消す。失敗しても版の不一致で弾かれるため、変更自体は成功として扱う。
  try {
    const others = (await sessions().get()).docs.filter((d) => d.id !== currentId && shared(d.data() as Ses));
    // 変更直後に新しいパスワードでログインした端末は消さない(消すときの版で判断する)。
    for (const o of others) {
      await db().runTransaction(async (tx) => {
        const [s, pw] = await Promise.all([tx.get(o.ref), tx.get(ref())]);
        if (s.exists && (s.data() as Ses).pwv !== fingerprint(currentHash(pw.data()?.hash))) tx.delete(o.ref);
      });
    }
  } catch (e) {
    console.error("旧セッションの削除に失敗しました", e instanceof Error ? e.message : e);
  }
}
