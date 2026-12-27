import Link from "next/link";
import { logoutAction, setPasswordAction } from "@/app/account/actions";
import PushToggle from "@/app/account/PushToggle";
import TransferIssuer from "@/app/account/TransferIssuer";
import { requireMember } from "@/lib/auth/member";
import { PW_MIN } from "@/lib/domain/member";
import { hashSecret } from "@/lib/domain/registration";
import { getMemberPasswordHash } from "@/lib/repo/members";

export const dynamic = "force-dynamic";
export const metadata = { title: "設定 | PLAYCE", robots: { index: false, follow: false } };

// 設定はここに一本化する(メニューやマイページに同じ入口を置かない)。本人の設定だけ(ログイン必須)。
export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ err?: string; done?: string }> }) {
  const m = await requireMember("/settings");
  const sp = await searchParams;
  const hasPassword = !!(await getMemberPasswordHash(m.id).catch(() => null));
  const input = "mt-1 block w-full rounded border border-line p-3 text-base";
  return (
    <main className="mx-auto max-w-md space-y-4 py-6">
      <h1 className="font-serif text-xl font-medium text-navy">設定</h1>
      <p className="text-sm text-soft">{m.nickname} さんの設定</p>
      {sp.done === "password" && <p className="rounded border border-line p-3 text-sm">パスワードを設定しました。Safariなど別の画面では、ニックネームとこのパスワードでログインできます。</p>}
      {sp.err && <p role="alert" className="rounded border border-red-400 p-3 text-sm">{sp.err}</p>}
      <Link href="/stamp/settings" className="grid gap-0.5 rounded-2xl border border-line p-3"><strong className="font-serif">スタンプカード設定</strong><span className="text-sm text-soft">競技ごとのON/OFFと特典表</span></Link>
      <Link href="/privacy" className="grid gap-0.5 rounded-2xl border border-line p-3"><strong className="font-serif">プライバシー・アクセス解析</strong><span className="text-sm text-soft">計測の内容と、停止のしかた</span></Link>
      <div id="push"><PushToggle owner={hashSecret(m.id).slice(0, 16)} /></div>
      <form id="password" action={setPasswordAction} className="space-y-3 rounded-2xl border border-line p-4">
        <h2 className="font-semibold">パスワード{hasPassword ? "を変更" : "を設定"}</h2>
        <p className="text-xs text-soft">受付のQRをスマホのカメラで読み取ると、ホーム画面のアプリではなくSafariが開き、ログインを求められます。そのときに使うパスワードです。{hasPassword ? "設定済みです。" : "はじめに1回、設定してください。"}</p>
        <input type="text" name="username" value={m.nickname} readOnly autoComplete="username" hidden />
        {hasPassword && <label className="block text-sm">いまのパスワード<input type="password" name="current" required maxLength={100} autoComplete="current-password" className={input} /></label>}
        <label className="block text-sm">新しいパスワード(8文字以上。長いほど安全)<input type="password" name="password" required minLength={PW_MIN} maxLength={100} autoComplete="new-password" className={input} /></label>
        <label className="block text-sm">もう一度入力<input type="password" name="again" required minLength={PW_MIN} maxLength={100} autoComplete="new-password" className={input} /></label>
        <button className="w-full rounded-2xl border border-line p-3">{hasPassword ? "変更する" : "設定する"}</button>
      </form>
      <div id="transfer"><TransferIssuer /></div>
      <form action={logoutAction}><button className="w-full rounded-2xl border border-red-300 p-3 text-red-700">ログアウト</button></form>
    </main>
  );
}
