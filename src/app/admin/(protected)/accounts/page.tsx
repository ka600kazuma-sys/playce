import { requireOwner } from "@/lib/auth/session";
import { PERMISSION_LABEL } from "@/lib/domain/adminAccount";
import { listMembers } from "@/lib/repo/members";
import { listAccounts, listGrants } from "@/lib/repo/adminAccounts";
import { legacyDisabled } from "@/lib/repo/adminSessions";
import { addAdminAction, changePasswordAction, disableAdminAction, grantMemberAction, legacyLoginAction, resetAdminAction, revokeMemberAction } from "./actions";

export const dynamic = "force-dynamic";
const input = "mt-1 block w-full rounded border p-3 text-base";
const button = "rounded border px-4 py-2 font-semibold";

function PasswordPair({ label }: { label: string }) {
  return (
    <>
      <label className="block text-sm font-semibold">{label}(14文字以上)
        <input type="password" name="password" required minLength={14} maxLength={200} autoComplete="new-password" className={input} />
      </label>
      <label className="block text-sm font-semibold">{label}(確認)
        <input type="password" name="password2" required maxLength={200} autoComplete="new-password" className={input} />
      </label>
    </>
  );
}
const Confirm = ({ text }: { text: string }) => (
  <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="confirm" required />{text}</label>
);

export default async function AccountsPage({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string }> }) {
  const admin = await requireOwner();
  const [{ ok, err }, accounts, stopped, grants, members] = await Promise.all([searchParams, listAccounts(), legacyDisabled(), listGrants(), listMembers()]);
  const nickname = new Map(members.map((m) => [m.id, m.nickname]));
  const candidates = members.filter((m) => !grants.some((g) => g.memberId === m.id));
  return (
    <main className="space-y-6">
      <h1 className="text-xl font-bold">管理者</h1>
      {ok && <p role="status" className="rounded border border-green-500 p-3 text-sm">{ok}</p>}
      {err && <p role="alert" className="rounded border border-red-400 p-3 text-sm">{err}</p>}

      <section className="space-y-2">
        <h2 className="font-bold">メンバーに管理者画面の利用を許可</h2>
        <p className="text-sm">許可した人は、アプリにログインすると、メニューの「管理者画面」から入れます(別のパスワードは不要)。権限は「{PERMISSION_LABEL.staff}」です: イベントの作成と編集、受付、メッセージなど。</p>
        <ul className="space-y-2">
          {grants.map((g) => (
            <li key={g.memberId} className="space-y-2 rounded border p-3">
              <p className="font-semibold">{g.name}{nickname.get(g.memberId) && nickname.get(g.memberId) !== g.name && <span className="font-normal">(いまのニックネーム: {nickname.get(g.memberId)})</span>} <span className="text-sm font-normal">許可: {g.grantedBy}</span></p>
              <details><summary className="cursor-pointer text-sm">利用を停止する</summary>
                <form action={revokeMemberAction.bind(null, g.memberId)} className="mt-2 space-y-2">
                  <Confirm text={`${g.name}さんが管理者画面を使えないようにする`} />
                  <button className={button}>停止する</button>
                </form>
              </details>
            </li>
          ))}
          {grants.length === 0 && <li className="text-sm">許可しているメンバーは、いません。</li>}
        </ul>
        <form action={grantMemberAction} className="space-y-2 rounded border p-3">
          <label className="block text-sm font-semibold">メンバー
            <select name="memberId" required defaultValue="" className={input}>
              <option value="" disabled>メンバーを選ぶ</option>
              {candidates.map((m) => <option key={m.id} value={m.id}>{m.nickname}({new Date(m.createdAt).toLocaleDateString("ja-JP", { timeZone: "Asia/Tokyo" })}登録)</option>)}
            </select>
          </label>
          <Confirm text="本人のアカウントであることを確認した" />
          <button className={button}>利用を許可する</button>
        </form>
      </section>

      <h2 className="font-bold">管理者アカウント(名前とパスワードでログイン。{PERMISSION_LABEL.owner})</h2>
      {!admin.id && <p className="rounded border border-amber-500 p-3 text-sm">いまは共有パスワードでログインしています。まず自分の名前のアカウントを追加し、一度ログアウトして、名前とパスワードで入り直せることを確認してください。</p>}

      <ul className="space-y-2">
        {accounts.map((a) => (
          <li key={a.id} className="space-y-2 rounded border p-3">
            <p className="font-semibold">{a.name}{a.id === admin.id && "(あなた)"} <span className="text-sm font-normal">{a.active ? "有効" : "無効"}・追加: {a.createdBy}</span></p>
            {a.id !== admin.id && (
              <>
                {a.active && (
                  <details><summary className="cursor-pointer text-sm">無効にする</summary>
                    <form action={disableAdminAction.bind(null, a.id)} className="mt-2 space-y-2">
                      <Confirm text={`${a.name}さんがログインできないようにする`} />
                      <button className={button}>無効にする</button>
                    </form>
                  </details>
                )}
                <details><summary className="cursor-pointer text-sm">{a.active ? "パスワードを再設定する" : "権限を付与し直す(パスワードを設定)"}</summary>
                  <form action={resetAdminAction.bind(null, a.id)} className="mt-2 space-y-2">
                    <PasswordPair label="新しいパスワード" />
                    <button className={button}>設定する</button>
                  </form>
                </details>
              </>
            )}
          </li>
        ))}
        {accounts.length === 0 && <li className="text-sm">個人アカウントは、まだありません。</li>}
      </ul>

      {admin.id && (
        <section className="space-y-2">
          <h2 className="font-bold">自分のパスワードを変更</h2>
          <form action={changePasswordAction} className="space-y-2">
            <label className="block text-sm font-semibold">いまのパスワード
              <input type="password" name="current" required maxLength={200} autoComplete="current-password" className={input} />
            </label>
            <PasswordPair label="新しいパスワード" />
            <button className={button}>変更する</button>
          </form>
        </section>
      )}

      <section className="space-y-2">
        <h2 className="font-bold">管理者アカウントを追加</h2>
        <p className="text-sm">お金・スタンプ・管理者の追加を含む、全ての操作ができます。</p>
        <form action={addAdminAction} className="space-y-2">
          <label className="block text-sm font-semibold">名前(ログインと操作履歴に使います)
            <input name="name" required maxLength={20} autoComplete="off" className={input} />
          </label>
          <PasswordPair label="初期パスワード" />
          <button className={button}>追加する</button>
        </form>
      </section>

      <section className="space-y-2">
        <h2 className="font-bold">共有パスワードでのログイン</h2>
        <p className="text-sm">いまの状態: {stopped ? "停止中" : "使える"}。全員が個人アカウントで入れるようになったら、停止をおすすめします(停止しないと、共有パスワードを知る人は、無効化した後でも入れます)。</p>
        <form action={legacyLoginAction.bind(null, !stopped)} className="space-y-2">
          <Confirm text={stopped ? "共有パスワードで入れるように戻す" : "個人アカウントでログインできることを確認した"} />
          <button className={button}>{stopped ? "再開する" : "停止する"}</button>
        </form>
      </section>
    </main>
  );
}
