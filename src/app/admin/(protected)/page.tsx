import Link from "next/link";
import { requireAdmin } from "@/lib/auth/session";
import { unreadCount } from "@/lib/repo/messages";
import { listAllEvents } from "@/lib/repo/adminEvents";
import { timeText, ymd } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function AdminHome({ searchParams }: { searchParams: Promise<{ denied?: string }> }) {
  const money = (await requireAdmin()).role === "owner"; // ページ単位でも検証する(レイアウトだけに頼らない)
  const unread = await unreadCount().catch(() => 0);
  const today = ymd(new Date().toISOString());
  const todays = (await listAllEvents().catch(() => [])).filter((e) => ymd(e.startAt) === today && e.status === "published").reverse();
  return (
    <main>
      <h1 className="text-xl font-bold">ホーム</h1>
      {(await searchParams).denied && <p role="alert" className="mt-3 rounded border border-red-400 p-3 text-sm">その操作をする権限がありません。</p>}
      {todays.length > 0 && (
        <section className="mt-3 space-y-2">
          <h2 className="font-semibold">今日のイベントの参加者一覧</h2>
          {todays.map((e) => <Link key={e.id} href={`/admin/events/${e.id}/reception`} className="block rounded bg-black p-3 font-semibold text-white">{timeText(e.startAt)}〜 {e.title}</Link>)}
        </section>
      )}
      <ul className="mt-3 space-y-2">
        <li><Link href="/admin/events/new" className="block rounded bg-blue-700 p-3 text-center font-semibold text-white">＋ 新規作成</Link></li>
        <li><Link href="/admin/events" className="block rounded border p-3 font-semibold">イベント一覧</Link></li>
        <li><Link href="/admin/members" className="block rounded border p-3 font-semibold">メンバー(参加者アカウント)の管理</Link></li>
        <li><Link href="/admin/messages" className="block rounded border p-3 font-semibold">参加者からのメッセージ{unread > 0 && <span className="ml-2 rounded bg-blue-600 px-2 py-0.5 text-xs text-white">未読 {unread}</span>}</Link></li>
        {money && <li><Link href="/admin/password" className="block rounded border p-3 font-semibold">共有パスワードの変更</Link></li>}
        <li><Link href="/" className="block rounded border p-3 font-semibold">公開カレンダーを見る</Link></li>
      </ul>
      <p className="mt-3 text-sm text-gray-600">参加者管理・受付{money && "・会計"}は、イベントの編集画面から開けます。</p>
    </main>
  );
}
