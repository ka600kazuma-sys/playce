import "server-only";
import { db } from "@/lib/firebase/admin";
import { PERMISSION_LABEL, adminNameKey, adminNameProblem, normalizeAdminName } from "@/lib/domain/adminAccount";
import { fingerprint, hashPassword, passwordProblem, verifyPassword } from "@/lib/domain/password";
import { hashSecret } from "@/lib/domain/registration";
import { sessionStillCurrent } from "@/lib/repo/adminPassword";
import { auditEntry, auditRef } from "@/lib/repo/adminAudit";
import { accountRef, authSettingRef, deleteAccountSessions, deleteMemberAdminSessions, grantRef, type Admin } from "@/lib/repo/adminSessions";

// 主催者(全ての操作ができる人)の個人アカウントと、登録メンバーへの利用許可。呼び出し側で requireOwner() を済ませること(findAccount はログイン処理用)。
//   adminAccounts/{ID}        … { name, passwordHash, active, createdAt, createdBy, updatedAt }。パスワードのアカウントは全権限。削除はせず、無効にする。
//   adminAccountNames/{キー}  … { accountId }。名前の重複を防ぐ。
//   adminMembers/{メンバーID}  … { name, grantedAt, grantedBy }。許可された登録メンバー(お金に関係しない操作だけ)。停止は削除。
//   adminSettings/auth        … { legacyDisabled, stoppedAt }。共有パスワードのログインを止めたか。
// パスワードはハッシュだけを保存する。アカウントの変更と履歴は、同じトランザクションで書く(記録のない権限変更を作らない)。
const col = () => db().collection("adminAccounts");
const nameRef = (key: string) => db().collection("adminAccountNames").doc(key);
type Account = { name: string; passwordHash: string; active: boolean; createdAt: number; createdBy: string };
export type AccountView = { id: string; name: string; active: boolean; createdAt: number; createdBy: string };
export type Result = { ok: true } | { ok: false; message: string };
const ng = (message: string): Result => ({ ok: false, message });
const validId = (id: string) => /^[A-Za-z0-9_-]{1,64}$/.test(id);

export async function listAccounts(): Promise<AccountView[]> {
  const snap = await col().get();
  return snap.docs.map((d) => {
    const a = d.data() as Account;
    return { id: d.id, name: a.name, active: a.active === true, createdAt: a.createdAt, createdBy: a.createdBy }; // ハッシュは返さない
  }).sort((a, b) => a.createdAt - b.createdAt);
}

export async function findAccount(name: string): Promise<({ id: string } & Account) | null> {
  if (adminNameProblem(name)) return null;
  const id = (await nameRef(adminNameKey(name)).get()).data()?.accountId;
  if (typeof id !== "string") return null;
  const a = (await accountRef(id).get()).data() as Account | undefined;
  return a ? { id, ...a } : null;
}

const DENIED = "この操作をする権限がありません";
const STALE = "あなたのアカウントは、この操作ができない状態です。ログインし直してください";
// 操作する人のログインが、いまも有効かを、同じトランザクションで確かめる(同時の無効化・停止・パスワード変更への対策)。
const stillOwner = async (tx: FirebaseFirestore.Transaction, actor: Admin) => {
  if (actor.role !== "owner" || !actor.ses?.id) return false;
  const s = (await tx.get(db().collection("adminSessions").doc(actor.ses.id))).data(); // ログアウト・期限切れ・版の更新
  return !!s && s.expiresAt > Date.now() && s.pwv === actor.ses.pwv && sessionStillCurrent(tx, actor.id, actor.ses);
};

export async function createAccount(rawName: string, password: string, actor: Admin): Promise<Result> {
  if (actor.role !== "owner") return ng(DENIED);
  const problem = adminNameProblem(rawName) ?? passwordProblem(password);
  if (problem) return ng(problem);
  const name = normalizeAdminName(rawName), passwordHash = await hashPassword(password);
  return db().runTransaction(async (tx): Promise<Result> => {
    if (!(await stillOwner(tx, actor))) return ng(STALE);
    const key = nameRef(adminNameKey(name));
    if ((await tx.get(key)).exists) return ng("同じ名前のアカウントがあります(無効にしたものも含みます)");
    const ref = col().doc(), now = Date.now();
    tx.create(ref, { name, passwordHash, active: true, createdAt: now, createdBy: actor.name, updatedAt: now });
    tx.create(key, { accountId: ref.id });
    tx.create(auditRef(), auditEntry(actor, "account", `「${name}」を管理者に追加(権限: ${PERMISSION_LABEL.owner})`));
    return { ok: true };
  });
}

// 無効化。自分自身と、最後の1人は無効にできない。
export async function disableAccount(id: string, actor: Admin): Promise<Result> {
  if (actor.role !== "owner") return ng(DENIED);
  if (!validId(id)) return ng("アカウントが見つかりません");
  if (id === actor.id) return ng("自分のアカウントは無効にできません(ほかの管理者に依頼してください)");
  const res = await db().runTransaction(async (tx): Promise<Result> => {
    if (!(await stillOwner(tx, actor))) return ng(STALE);
    const all = (await tx.get(col())).docs;
    const target = all.find((d) => d.id === id);
    if (!target) return ng("アカウントが見つかりません");
    if (target.data().active !== true) return { ok: true };
    if (all.filter((d) => d.data().active === true).length <= 1) return ng("全ての操作ができる人が1人だけのため、無効にできません");
    tx.update(target.ref, { active: false, updatedAt: Date.now() });
    tx.create(auditRef(), auditEntry(actor, "account", `「${target.data().name}」の権限を停止(無効化)`));
    return { ok: true };
  });
  if (res.ok) await deleteAccountSessions(id).catch(() => {});
  return res;
}

// ほかの主催者が、新しいパスワードを設定して有効にする(忘れた人の復旧・無効化の取り消し)。以前のログインはすべて無効になる。
export async function resetAccount(id: string, password: string, actor: Admin): Promise<Result> {
  if (actor.role !== "owner") return ng(DENIED);
  if (!validId(id)) return ng("アカウントが見つかりません");
  if (id === actor.id) return ng("自分のパスワードは、「自分のパスワードを変更」から変えてください");
  const problem = passwordProblem(password);
  if (problem) return ng(problem);
  const passwordHash = await hashPassword(password);
  const res = await db().runTransaction(async (tx): Promise<Result> => {
    if (!(await stillOwner(tx, actor))) return ng(STALE);
    const s = await tx.get(accountRef(id));
    if (!s.exists) return ng("アカウントが見つかりません");
    tx.update(s.ref, { passwordHash, active: true, updatedAt: Date.now() });
    tx.create(auditRef(), auditEntry(actor, "account", s.data()!.active === true ? `「${s.data()!.name}」のパスワードを再設定` : `「${s.data()!.name}」に権限を付与し直し(有効化・パスワード再設定)`));
    return { ok: true };
  });
  if (res.ok) await deleteAccountSessions(id).catch(() => {});
  return res;
}

// 本人のパスワード変更。いまのパスワードが必要。この端末のログインは保ち、ほかの端末はログアウトされる。
export async function changeOwnPassword(id: string, current: string, next: string, sessionToken: string): Promise<Result> {
  const problem = passwordProblem(next);
  if (problem) return ng(problem);
  const before = (await accountRef(id).get()).data() as Account | undefined;
  if (!before?.active || !(await verifyPassword(current, before.passwordHash))) return ng("いまのパスワードが違います");
  const passwordHash = await hashPassword(next);
  return db().runTransaction(async (tx): Promise<Result> => {
    const session = db().collection("adminSessions").doc(hashSecret(sessionToken));
    const [a, s] = await Promise.all([tx.get(accountRef(id)), tx.get(session)]);
    if (a.data()?.active !== true || a.data()?.passwordHash !== before.passwordHash || s.data()?.accountId !== id) return ng("状態が変わったため、変更できませんでした。ログインし直してください");
    tx.update(a.ref, { passwordHash, updatedAt: Date.now() });
    tx.update(session, { pwv: fingerprint(passwordHash) });
    tx.create(auditRef(), auditEntry({ name: before.name, role: "owner" }, "account", "自分のパスワードを変更"));
    return { ok: true };
  });
}

// 共有パスワードのログインを止める/再開する。止められるのは、主催者の個人アカウントでログインできている人だけ(締め出し防止)。
export async function setLegacyDisabled(disabled: boolean, actor: Admin): Promise<Result> {
  if (actor.role !== "owner") return ng(DENIED);
  if (disabled && !actor.id) return ng("全ての操作ができる個人アカウントでログインし直してから操作してください(個人でログインできることの確認です)");
  return db().runTransaction(async (tx): Promise<Result> => {
    if (!(await stillOwner(tx, actor))) return ng(STALE);
    const stoppedAt = disabled ? Date.now() : ((await tx.get(authSettingRef())).data()?.stoppedAt ?? null);
    tx.set(authSettingRef(), { legacyDisabled: disabled, stoppedAt, updatedAt: Date.now(), updatedBy: actor.name });
    tx.create(auditRef(), auditEntry(actor, "account", disabled ? "共有パスワードでのログインを停止" : "共有パスワードでのログインを再開"));
    return { ok: true };
  });
}

// ---- 登録メンバーへの利用許可(お金に関係しない操作だけ) ----
export type GrantView = { memberId: string; name: string; grantedAt: number; grantedBy: string };
export async function listGrants(): Promise<GrantView[]> {
  const snap = await db().collection("adminMembers").get();
  return snap.docs.map((d) => ({ memberId: d.id, ...(d.data() as Omit<GrantView, "memberId">) })).sort((a, b) => a.grantedAt - b.grantedAt);
}

// 記録には、許可した時点のニックネームを使い続ける(後で名前を変えても、別の人に見えないように)。
export async function grantMember(memberId: string, actor: Admin): Promise<Result> {
  if (actor.role !== "owner") return ng(DENIED);
  if (!validId(memberId)) return ng("メンバーを選んでください");
  return db().runTransaction(async (tx): Promise<Result> => {
    if (!(await stillOwner(tx, actor))) return ng(STALE);
    const [member, grants] = await Promise.all([tx.get(db().collection("members").doc(memberId)), tx.get(db().collection("adminMembers"))]);
    const name = member.data()?.nickname;
    if (typeof name !== "string") return ng("メンバーが見つかりません");
    if (grants.docs.some((d) => d.id === memberId)) return { ok: true };
    const key = adminNameKey(name);
    if (adminNameProblem(name) || (await tx.get(nameRef(key))).exists || grants.docs.some((d) => adminNameKey(String(d.data().name)) === key)) {
      return ng("このニックネームは、ほかの管理者や記録上の名前と区別できないため、許可できません。ニックネームを変更してからお試しください");
    }
    tx.create(grantRef(memberId), { name, grantedAt: Date.now(), grantedBy: actor.name });
    tx.create(auditRef(), auditEntry(actor, "account", `「${name}」に管理者画面の利用を許可(権限: ${PERMISSION_LABEL.staff})`));
    return { ok: true };
  });
}

export async function revokeMember(memberId: string, actor: Admin): Promise<Result> {
  if (actor.role !== "owner") return ng(DENIED);
  if (!validId(memberId)) return ng("メンバーが見つかりません");
  const res = await db().runTransaction(async (tx): Promise<Result> => {
    if (!(await stillOwner(tx, actor))) return ng(STALE);
    const g = await tx.get(grantRef(memberId));
    if (!g.exists) return { ok: true };
    tx.delete(grantRef(memberId));
    tx.create(auditRef(), auditEntry(actor, "account", `「${g.data()!.name}」の管理者画面の利用を停止`));
    return { ok: true };
  });
  if (res.ok) await deleteMemberAdminSessions(memberId).catch(() => {}); // 検証でも弾くため、失敗してもよい
  return res;
}
