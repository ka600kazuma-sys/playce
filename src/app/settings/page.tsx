import Link from "next/link";
import { logoutAction } from "@/app/account/actions";
import { requireMember } from "@/lib/auth/member";

export const dynamic = "force-dynamic";
export const metadata = { title: "設定 | PLAYCE", robots: { index: false, follow: false } };

// 設定の入口。各設定はいまある画面のものをそのまま使う(ここでは作り直さない)。本人の設定だけ(ログイン必須)。
const LINKS = [
  { href: "/stamp/settings", title: "スタンプカード設定", note: "競技ごとのON/OFFと特典表" },
  { href: "/account#push", title: "通知を受け取る", note: "通知のON/OFF" },
  { href: "/account#password", title: "パスワード変更", note: "ログインに使うパスワードの設定・変更" },
  { href: "/account#transfer", title: "機種変更・引き継ぎ", note: "引き継ぎコードの発行" },
];

export default async function SettingsPage() {
  const m = await requireMember("/settings");
  return (
    <main className="mx-auto max-w-md space-y-4 py-6">
      <h1 className="font-serif text-xl font-medium text-navy">設定</h1>
      <p className="text-sm text-soft">{m.nickname} さんの設定</p>
      <ul className="space-y-2">
        {LINKS.map((l) => (
          <li key={l.href}>
            <Link href={l.href} className="grid gap-0.5 rounded-2xl border border-line p-3"><strong className="font-serif">{l.title}</strong><span className="text-sm text-soft">{l.note}</span></Link>
          </li>
        ))}
      </ul>
      <form action={logoutAction}><button className="w-full rounded-2xl border border-red-300 p-3 text-red-700">ログアウト</button></form>
    </main>
  );
}
