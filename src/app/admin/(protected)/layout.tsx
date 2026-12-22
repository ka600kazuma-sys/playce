import Link from "next/link";
import { requireAdmin } from "@/lib/auth/session";
import { unreadCount } from "@/lib/repo/messages";
import AdminPushSync from "@/components/AdminPushSync";
import { LogoutButton } from "./LogoutButton";
import { AdminChrome } from "./AdminChrome";
import { opsPreview } from "@/lib/preview/mode";

export const dynamic = "force-dynamic";
export const metadata = { title: "PLAYCE 管理者画面", robots: { index: false, follow: false } };

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const admin = await requireAdmin();
  const unread = await unreadCount().catch(() => 0); // 取得できなくても管理画面は使えるようにする
  return (
    <div className="mx-auto max-w-3xl p-4">
      {opsPreview() && (
        <div role="status" className="mb-3 rounded-xl border-2 border-[#c98a00] bg-[#fff1d0] p-3 text-sm font-semibold text-[#5c4100] print:hidden">
          プレビューモード（ダミーデータ・本番データには触れていません）
          <div className="mt-1 flex flex-wrap gap-3 font-normal">
            <span>表示中: {admin.role === "owner" ? "全ての操作ができる画面" : "お金に関係しない操作だけの画面"}</span>
            <a className="underline" href={`/api/preview/role?as=${admin.role === "owner" ? "staff" : "owner"}`}>{admin.role === "owner" ? "お金に関係しない操作だけの表示に切り替え" : "全ての操作の表示に戻す"}</a>
          </div>
        </div>
      )}
      <AdminChrome menu={<>
        <div className="flex items-center justify-between">
          <Link href="/admin" className="font-semibold">PLAYCE 管理者画面</Link>
          <span className="flex items-center gap-3"><span>{admin.name}</span><LogoutButton member={admin.member === true} /></span>
        </div>
        <nav aria-label="管理メニュー" className="flex flex-wrap gap-2">
          <Link href="/" className="rounded border px-3 py-1.5 font-semibold">← カレンダーを見る</Link>
          <Link href="/admin/events" className="rounded border px-3 py-1.5 font-semibold">イベント一覧</Link>
          <Link href="/admin/events/new" className="rounded bg-blue-700 px-3 py-1.5 font-semibold text-white">＋ 新規作成</Link>
          <Link href="/admin/members" className="rounded border px-3 py-1.5">メンバー</Link>
          {admin.role === "owner" && <Link href="/admin/stamp" className="rounded border px-3 py-1.5">スタンプ</Link>}
          <Link href="/admin/venues" className="rounded border px-3 py-1.5">会場</Link>
          <Link href="/admin/push" className="rounded border px-3 py-1.5">通知</Link>
          {admin.role === "owner" && <Link href="/admin/accounts" className="rounded border px-3 py-1.5">管理者</Link>}
          {admin.role === "owner" && <Link href="/admin/audit" className="rounded border px-3 py-1.5">操作履歴</Link>}
          <Link href="/admin/messages" className="rounded border px-3 py-1.5">メッセージ{unread > 0 && <span className="ml-1 rounded bg-blue-600 px-1.5 py-0.5 text-xs text-white">{unread}</span>}</Link>
          {admin.role === "owner" && <Link href="/admin/password" className="rounded border px-3 py-1.5">共有パスワード</Link>}
        </nav>
      </>}>
        {children}
      </AdminChrome>
      <AdminPushSync />
    </div>
  );
}
