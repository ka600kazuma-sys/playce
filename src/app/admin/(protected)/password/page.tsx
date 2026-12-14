import { requireOwner } from "@/lib/auth/session";
import { MAX_LENGTH, MIN_LENGTH } from "@/lib/domain/password";
import { legacyDisabled } from "@/lib/repo/adminSessions";
import { adminPasswordUpdatedAt } from "@/lib/repo/adminPassword";
import { changePasswordAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "共有パスワードの変更 | PLAYCE 管理者画面", robots: { index: false, follow: false } };

const ERRORS: Record<string, string> = {
  short: `${MIN_LENGTH}文字以上にしてください(長い文章・単語をつないだものがおすすめです)。`,
  long: `${MAX_LENGTH}文字以内にしてください。`,
  repeat: "同じ文字の繰り返しは使えません。違う文字を混ぜてください。",
  mismatch: "2回の入力が一致しません。もう一度入力してください。",
  ratelimit: "変更の回数が多すぎます。1時間ほど待ってからお試しください。",
  stopped: "共有パスワードでのログインは停止中のため、変更できません。",
  error: "変更できませんでした。時間をおいて、もう一度お試しください。",
};

export default async function AdminPassword({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string }> }) {
  await requireOwner(); // ページ単位でも検証する(レイアウトだけに頼らない)
  const sp = await searchParams;
  const [updatedAt, stopped] = await Promise.all([adminPasswordUpdatedAt(), legacyDisabled().catch(() => null)]);
  const updatedText = updatedAt ? new Intl.DateTimeFormat("ja-JP", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Tokyo" }).format(new Date(updatedAt)) : null;
  return (
    <main className="space-y-4">
      <h1 className="text-xl font-bold">共有パスワードの変更</h1>
      {sp.ok && <p className="rounded border border-green-600 p-3 text-sm">パスワードを変更しました。この端末はログインしたままです。共有パスワードでログインしていた他の端末はログアウトされました。次に共有パスワードでログインするときは、新しいパスワードを使ってください。</p>}
      {sp.err && <p role="alert" className="rounded border border-red-400 p-3 text-sm">{ERRORS[sp.err] ?? ERRORS.error}</p>}
      {stopped !== false ? (
        <p className="rounded border border-amber-500 p-3 text-sm">{stopped ? "共有パスワードでのログインは停止中です。変更するには、「管理者」画面で再開してください。" : "いまの状態を確認できないため、変更できません。時間をおいて開き直してください。"}</p>
      ) : (<>
        <div className="space-y-2 rounded border p-3 text-sm">
          <p>いまのパスワードは入力不要です(ログイン中であることで確認しています)。</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>新しいパスワードは{MIN_LENGTH}文字以上・{MAX_LENGTH}文字以内で、同じ文字の繰り返しは使えません。長い文章や、単語をつないだものがおすすめです。</li>
            <li>変更すると、<strong>共有パスワードでログインしている他の端末はログアウト</strong>されます。この端末はログインしたままです。名前でログインしている人は、そのままです。</li>
            <li>変更する前に、新しいパスワードをパスワードマネージャーやメモに保存してください。全ての端末でログアウトしたあとに忘れると、復旧に手間がかかります。</li>
          </ul>
          {updatedText && <p className="text-gray-600">前回の変更: {updatedText}</p>}
        </div>
        <form action={changePasswordAction} className="space-y-3 rounded border p-3">
          <label className="block text-sm font-semibold">新しいパスワード
            <input type="password" name="password" required autoComplete="new-password" className="mt-1 w-full rounded border p-3" />
          </label>
          <label className="block text-sm font-semibold">新しいパスワード(確認のため、もう一度)
            <input type="password" name="confirm" required autoComplete="new-password" className="mt-1 w-full rounded border p-3" />
          </label>
          <button className="w-full rounded bg-black p-3 font-semibold text-white">パスワードを変更する</button>
        </form>
      </>)}
    </main>
  );
}
