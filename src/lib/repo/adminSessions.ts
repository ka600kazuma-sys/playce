import "server-only";
import { db } from "@/lib/firebase/admin";
import { LEGACY_NAME, type AdminRole } from "@/lib/domain/adminAccount";
import { isLiveAdminSession } from "@/lib/domain/adminPush";
import { fingerprint } from "@/lib/domain/password";
import { hashSecret, isTokenShape, newToken } from "@/lib/domain/registration";
import { authSettingRef, effectiveAdminPasswordHash } from "@/lib/repo/adminPassword";

export { authSettingRef };

// 主催者のログインセッション。Cookieにはトークン、DBにはそのハッシュだけを保存する。
// 有効期限つき。accountId は個人アカウント、memberId は利用を許可された登録メンバー、どちらもなければ共有パスワード(移行期間)。
// メンバーの管理者セッションは、参加者のログインに結び付ける(ログアウト・引き継ぎ・許可の停止で使えなくなる)。
// パスワードを変える(pwv が変わる)と無効になる。個人アカウントは、無効化した時点で使えなくなる。
export const SESSION_MS = 30 * 24 * 60 * 60 * 1000; // 30日(ログインした時点から固定。使っても延長しない)
const col = () => db().collection("adminSessions");
export const accountRef = (id: string) => db().collection("adminAccounts").doc(id);

export const legacyDisabled = async () => (await authSettingRef().get()).data()?.legacyDisabled === true;
// 共有パスワードのセッションが使えるか。停止中は不可。停止より前に作ったセッションは、再開しても復活しない。
const legacyBlocked = async (createdAt: number) => {
  const s = (await authSettingRef().get()).data();
  return s?.legacyDisabled === true || createdAt <= (s?.stoppedAt ?? -1);
};

// adminMembers/{メンバーID}: { name(許可した時点のニックネーム), grantedAt, grantedBy }。文書がある間だけ利用できる。
export const grantRef = (memberId: string) => db().collection("adminMembers").doc(memberId);
export const grantedAdmin = async (memberId: string): Promise<{ name: string; grantedAt: number } | null> => ((await grantRef(memberId).get()).data() as { name: string; grantedAt: number } | undefined) ?? null;

export type SessionData = { createdAt: number; expiresAt: number; pwv: string; accountId?: string; memberId?: string; memberSession?: string; grantedAt?: number };
// ses は、パスワードで入ったセッションの版(保存の直前の再確認に使う。画面へは渡さない)。
export type Admin = { id: string | null; name: string; role: AdminRole; member?: boolean; ses?: { id?: string; pwv: string; createdAt: number } };

// createdAt は、停止状態を確かめる前の時刻を渡す(確認の直後に停止された場合も、使えないように)。
export async function createSession(pwv: string, accountId?: string, createdAt = Date.now()): Promise<{ token: string }> {
  const { token, hash } = newToken();
  await col().doc(hash).create({ createdAt, expiresAt: createdAt + SESSION_MS, expireAt: new Date(createdAt + SESSION_MS + 24 * 3600e3), pwv, ...(accountId ? { accountId } : {}) });
  return { token };
}

// grantedAt は許可の版。停止して許可し直すと変わり、以前のセッションは使えない。
export async function createMemberAdminSession(memberId: string, memberToken: string, grantedAt: number): Promise<{ token: string }> {
  const { token, hash } = newToken();
  const now = Date.now();
  await col().doc(hash).create({ createdAt: now, expiresAt: now + SESSION_MS, expireAt: new Date(now + SESSION_MS + 24 * 3600e3), pwv: "", memberId, memberSession: hashSecret(memberToken), grantedAt });
  return { token };
}

// 主催者がパスワードを再設定したあとは、それより前からのログインでは入れない(許可し直しても)。
export async function loginPredatesReset(memberId: string, memberToken: string): Promise<boolean> {
  const [ses, member] = await Promise.all([db().collection("memberSessions").doc(hashSecret(memberToken)).get(), db().collection("members").doc(memberId).get()]);
  return (ses.data()?.createdAt ?? 0) <= (member.data()?.adminCutoffAt ?? -1);
}

// 許可されたメンバー本人のログインが、いまも有効か。
async function memberOwner(s: SessionData, now: number): Promise<Admin | null> {
  if (!s.memberId || !s.memberSession || s.expiresAt <= now) return null;
  const [grant, ses, member] = await Promise.all([grantedAdmin(s.memberId), db().collection("memberSessions").doc(s.memberSession).get(), db().collection("members").doc(s.memberId).get()]);
  const m = ses.data() as { memberId: string; createdAt: number; expiresAt: number; pwv?: string } | undefined, md = member.data() as { passwordHash?: string; adminCutoffAt?: number } | undefined;
  if (!grant || grant.grantedAt !== s.grantedAt || !m || !md || m.memberId !== s.memberId || m.expiresAt <= now || m.createdAt <= (md.adminCutoffAt ?? -1) || (m.pwv && md.passwordHash && m.pwv !== fingerprint(md.passwordHash))) return null;
  return { id: s.memberId, name: grant.name, role: "staff", member: true };
}

// このセッションの持ち主。使えないセッションなら null。
export async function sessionOwner(s: SessionData | undefined, now = Date.now()): Promise<Admin | null> {
  if (!s) return null;
  if (s.memberId) return memberOwner(s, now);
  if (s.accountId) {
    const a = (await accountRef(s.accountId).get()).data();
    return a?.active === true && isLiveAdminSession(s, fingerprint(a.passwordHash), now) ? { id: s.accountId, name: a.name, role: "owner", ses: { pwv: s.pwv, createdAt: s.createdAt } } : null;
  }
  const hash = await effectiveAdminPasswordHash(); // 読めないときは例外(呼び出し側は、主催者として扱わない)
  if (!hash || !isLiveAdminSession(s, fingerprint(hash), now) || (await legacyBlocked(s.createdAt))) return null;
  return { id: null, name: LEGACY_NAME, role: "owner", ses: { pwv: s.pwv, createdAt: s.createdAt } }; // 共有パスワードは主催者として扱う(移行期間)
}

// 共有パスワードが未設定(設定ミス)で、共有パスワードのセッションを確かめられない状態。登録は消さずに残す。
export const unverifiable = async (s: SessionData) => !s.accountId && !s.memberId && !(await effectiveAdminPasswordHash());

// memberToken は、このリクエストの参加者 Cookie。メンバーの管理者セッションは、同じ本人のログインと一緒のときだけ使える。
export async function getSessionOwner(token: string, memberToken?: string): Promise<Admin | null> {
  if (!isTokenShape(token)) return null;
  const ref = col().doc(hashSecret(token));
  const s = (await ref.get()).data() as SessionData | undefined;
  if (!s) return null;
  const owner = await sessionOwner(s);
  if (owner?.ses) owner.ses.id = ref.id;
  if (owner?.member && (!memberToken || hashSecret(memberToken) !== s.memberSession)) return null;
  // 使えなくなったセッションは消す。共有パスワードが未設定(設定ミス)のときは残す。
  if (!owner && !(await unverifiable(s))) {
    // 確認している間に版が更新されたセッション(本人のパスワード変更)は消さない。
    await db().runTransaction(async (tx) => { if ((await tx.get(ref)).data()?.pwv === s.pwv) tx.delete(ref); }).catch(() => {});
  }
  return owner;
}

export async function deleteSession(token: string): Promise<void> {
  if (isTokenShape(token)) await col().doc(hashSecret(token)).delete();
}

// 無効化・パスワード再設定のあとの片付け(検証でも弾くため、失敗してもよい)。
export async function deleteAccountSessions(accountId: string): Promise<void> {
  for (const d of (await col().where("accountId", "==", accountId).get()).docs) await d.ref.delete();
}
export async function deleteMemberAdminSessions(memberId: string): Promise<void> {
  for (const d of (await col().where("memberId", "==", memberId).get()).docs) await d.ref.delete();
}
