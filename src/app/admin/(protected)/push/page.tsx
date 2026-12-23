import { randomUUID } from "node:crypto";
import Link from "next/link";
import { requireAdmin } from "@/lib/auth/session";
import { PUSH_BODY_MAX, PUSH_TITLE_MAX, parsePushTarget, targetValue } from "@/lib/domain/push";
import { listPushSends, listPushTargets, resolveAudience } from "@/lib/repo/push";
import { dateText, timeText } from "@/lib/format";
import { sendPushAction } from "./actions";

export const dynamic = "force-dynamic";
const AUTO_LABEL: Record<string, string> = { "event-change": "中止・変更のお知らせ", promotion: "繰上げのお知らせ", reminder: "前日リマインド" };

export default async function PushPage({ searchParams }: { searchParams: Promise<{ target?: string; err?: string; sent?: string; failed?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const target = parsePushTarget(sp.target ?? "all") ?? { type: "all" as const };
  let events, audience, history;
  try { [events, audience, history] = await Promise.all([listPushTargets(), resolveAudience(target), listPushSends()]); }
  catch { return <main className="p-4">読み込めませんでした。時間をおいて再度お試しください。</main>; }
  const when = (ms: number) => `${dateText(new Date(ms).toISOString())} ${timeText(new Date(ms).toISOString())}`;
  const input = "mt-1 block w-full rounded border p-2 text-base";
  return (
    <main className="space-y-4">
      <Link href="/admin" className="text-sm">← 管理者画面</Link>
      <h1 className="text-xl font-bold">通知を送る</h1>
      {!process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY && <p className="rounded border border-red-400 p-3 text-sm">通知の設定(VAPID公開鍵)がまだのため、参加者は通知を ON にできません。</p>}
      {sp.sent !== undefined && <p role="status" className="rounded border border-blue-500 bg-blue-50 p-3 text-sm">送信しました。成功 {Number(sp.sent) || 0} 件 / 失敗 {Number(sp.failed) || 0} 件</p>}
      {sp.err && <p role="alert" className="rounded border border-red-400 p-3 text-sm">{sp.err}</p>}

      <nav aria-label="宛先" className="space-y-1 rounded border p-3">
        <p className="text-sm font-semibold">宛先を選ぶ(選ぶと、下に人数が出ます)</p>
        {[{ value: "all", label: "すべての会員" }, ...events.map((e) => ({ value: `event:${e.id}`, label: `申込者: ${dateText(e.startAt)} ${e.title}` }))].map((o) => (
          <Link key={o.value} href={`/admin/push?target=${encodeURIComponent(o.value)}`} aria-current={o.value === targetValue(target) ? "true" : undefined}
            className={`block rounded border px-3 py-1.5 text-sm ${o.value === targetValue(target) ? "border-blue-600 bg-blue-50 font-semibold" : ""}`}>{o.label}</Link>
        ))}
      </nav>

      {!audience ? <p className="text-sm">この開催は宛先にできません。宛先を選び直してください。</p> : (
        <form action={sendPushAction} className="space-y-3 rounded border p-3">
          <p className="font-semibold">{audience.eventTitle ? `「${audience.eventTitle}」の申込者` : "すべての会員"}: {audience.members}人({audience.targets.length}端末)</p>
          <p className="text-xs text-gray-600">通知を ON にしてログイン中の端末だけが対象です。アカウントのない申込者には届きません。</p>
          <input type="hidden" name="target" value={targetValue(target)} />
          <input type="hidden" name="sendId" value={randomUUID()} />
          <label className="block text-sm">タイトル(最大{PUSH_TITLE_MAX}文字)<input name="title" required maxLength={PUSH_TITLE_MAX} className={input} /></label>
          <label className="block text-sm">本文(最大{PUSH_BODY_MAX}文字)<textarea name="body" required maxLength={PUSH_BODY_MAX} rows={4} className={input} /></label>
          <p className="text-xs text-gray-600">通知はロック画面にも表示されます。個人名など、見られて困る内容は書かないでください。</p>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="confirm" value="yes" required />上の宛先に送ります(取り消せません)</label>
          <button disabled={audience.targets.length === 0} className="rounded bg-blue-700 px-4 py-2 font-semibold text-white disabled:opacity-40">送信する</button>
        </form>
      )}

      <section className="space-y-2">
        <h2 className="font-semibold">送信履歴(新しい順・30件)</h2>
        {history.length === 0 && <p className="text-sm text-gray-500">まだ送信していません。</p>}
        <ul className="space-y-2">
          {history.map((h) => (
            <li key={h.id} className="rounded border p-3">
              <strong>{h.title}</strong>
              <p className="whitespace-pre-wrap text-sm">{h.body}</p>
              <p className="text-sm text-gray-600">{when(h.at)} ・ {h.auto === "new-event" ? "自動: 新しい開催の追加 → すべての会員" : h.auto ? `自動: ${AUTO_LABEL[h.auto] ?? h.auto} → ${h.eventTitle ?? h.eventId}` : h.targetType === "all" ? "すべての会員" : `申込者: ${h.eventTitle ?? h.eventId}`} ・ 対象 {h.targetCount}端末({h.memberCount}人)・ 成功 {h.successCount} ・ 失敗 {h.failureCount}{h.status === "sending" && " ・ 完了が確認できていません"}</p>
              {h.errorCodes?.length > 0 && <p className="text-xs text-gray-500">失敗の理由: {h.errorCodes.join(", ")}</p>}
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
