import Link from "next/link";
import { redirect } from "next/navigation";
import { getMember } from "@/lib/auth/member";
import { getAdmin } from "@/lib/auth/session";
import { grantedAdmin } from "@/lib/repo/adminSessions";
import { enterAdminAction } from "../enterAction";
import { LoginForm } from "./LoginForm";

export const dynamic = "force-dynamic";
export const metadata = { title: "主催者ログイン", robots: { index: false, follow: false } };

export default async function LoginPage() {
  if (await getAdmin()) redirect("/admin");
  const member = await getMember();
  const granted = member ? await grantedAdmin(member.id).then((g) => !!g, () => false) : false;
  return (
    <main className="mx-auto max-w-sm space-y-4 p-4">
      <h1 className="text-xl font-bold">PLAYCE 主催者ログイン</h1>
      <p className="text-sm">自分の名前とパスワードを入力してください。個人の名前がまだない場合(これまでの共有パスワード)は、名前を空欄のままにしてください。</p>
      {granted && <form action={enterAdminAction}><button className="w-full rounded bg-black p-3 font-semibold text-white">{member!.nickname}さんとして管理者画面に入る</button></form>}
      <LoginForm />
      <Link href="/" className="block rounded border p-3 text-center font-semibold">← カレンダーに戻る</Link>
    </main>
  );
}
