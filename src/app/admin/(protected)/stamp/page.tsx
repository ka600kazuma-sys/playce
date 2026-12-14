import { headers } from "next/headers";
import { requireOwner } from "@/lib/auth/session";
import { adminQrTokens, adminStampEvents, getTiers } from "@/lib/repo/stamps";
import { QR_STAMP_ENABLED, STAMP_SPORTS, STAMP_SPORT_LABEL } from "@/lib/domain/stamps";
import { dateText, timeText } from "@/lib/format";
import { publicOrigin } from "@/lib/domain/origin";
import { QrCode } from "./QrCode";
import { saveTiersAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "スタンプカード | PLAYCE 管理者画面", robots: { index: false, follow: false } };

const ERR: Record<string, string> = { "1": "金額が正しくありません(0〜100000の整数)。", "2": "処理できませんでした。時間をおいて、もう一度お試しください。" };

export default async function AdminStamp({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string }> }) {
  await requireOwner();
  const sp = await searchParams;
  const h = await headers();
  // 付け忘れ用QRに入れる、公開用のアドレス。Host は、本番では内部のアドレス(*.run.app。直接開くと Forbidden)のことがあるため使わない。本番は PUBLIC_ORIGIN、開発はヘッダー。
  const origin = publicOrigin({ configured: process.env.PUBLIC_ORIGIN, forwardedHost: h.get("x-forwarded-host"), host: h.get("host"), allowHeaders: process.env.NODE_ENV !== "production" }); // 本番は、設定(PUBLIC_ORIGIN)だけを使う(ヘッダーは、クライアント由来の値が混ざりうるため)
  const [tiers, events] = await Promise.all([getTiers(), adminStampEvents().catch(() => null)]);
  return (
    <main className="space-y-4">
      <h1 className="text-xl font-bold">スタンプカード</h1>
      <nav className="flex flex-wrap gap-2 text-sm"><a href="/admin/stamp/members" className="rounded border px-3 py-2">会員のスタンプ操作(付与・取り消し・クーポン)</a><a href="/admin/stamp/settings" className="rounded border px-3 py-2">特典内容・クーポンの設定</a></nav>
      <p className="rounded border border-amber-400 p-2 text-xs">下の「割引額」は旧方式(直接値引き)の設定で、現在は使われません。特典は、上の「特典内容・クーポンの設定」で決めます。</p>
      <p className="rounded border p-3 text-sm">ポイントは、<strong>受付をして参加費の支払いを確認すると、自動で付きます</strong>(会員の申込で、スタンプカードがON、参加費が1円以上の回。1イベント1回)。付いていない分は「会員のスタンプ操作」から付与してください。会場のタグ{!QR_STAMP_ENABLED && "・付け忘れ用のQR"}での付与は終了しました。</p>
      {sp.ok === "1" && <p className="rounded border p-3 text-sm">割引額を保存しました(履歴に残ります)。</p>}
      {sp.err && <p role="alert" className="rounded border border-red-400 p-3 text-sm">{ERR[sp.err] ?? ERR["2"]}</p>}

      <form action={saveTiersAction} className="space-y-3 rounded border p-3">
        <h2 className="font-semibold">割引額(3ポイント目・5ポイント目の回に引く金額)</h2>
        <p className="text-xs text-gray-600">参加費を超える割引にはなりません。5ポイントの次は0に戻ります。変更は、これから適用する割引から有効です(適用済みの割引は変わりません)。</p>
        <div className="grid grid-cols-3 gap-2 text-sm">
          <div />
          <div className="font-semibold">3ポイント目</div><div className="font-semibold">5ポイント目</div>
          {STAMP_SPORTS.map((s) => (
            <div key={s} className="contents">
              <div className="self-center">{STAMP_SPORT_LABEL[s]}</div>
              <input type="number" name={`${s}_3`} min={0} max={100000} step={50} required defaultValue={tiers[s][3]} className="rounded border p-2" aria-label={`${STAMP_SPORT_LABEL[s]}の3ポイント目の割引(円)`} />
              <input type="number" name={`${s}_5`} min={0} max={100000} step={50} required defaultValue={tiers[s][5]} className="rounded border p-2" aria-label={`${STAMP_SPORT_LABEL[s]}の5ポイント目の割引(円)`} />
            </div>
          ))}
        </div>
        <button className="rounded bg-black px-4 py-2 font-semibold text-white">保存する</button>
      </form>

      <section className="space-y-2">
        <h2 className="font-semibold">イベントごとのスタンプ取得人数{QR_STAMP_ENABLED && " / 付け忘れ用のQR(1個・2個)"}</h2>
        {QR_STAMP_ENABLED && (
          <p className="text-xs text-gray-600">スタンプを付けられなかった人用のQRです。イベントごとに「1個」「2個」の2種類があり、参加者がアプリの「QRを読み取る」(アプリを使っていない人は、スマホのカメラで読んで、ニックネームとパスワードを登録)で読むと、そのイベントに、その個数のスタンプが付きます(申込の有無は問いません。スタンプカードがOFFでも、自動でONになります。1人につき1イベント1回だけで、すでに受付などで付いた人には付きません)。QRを知っている人は、来ていなくても付けられるため、会場で来場者にだけ見せてください。2個のQRは、前回も付けられなかった人用です(5ポイントの次は1に戻るため、4ポイントの人に2個付くと、1ポイントになります)。このQRは、そのイベントの終了から90日間、読み取れます(この画面に出るのは、終了から14日以内のイベントです)。同じイベントの1個用・2個用を、同時に参加者へ見せないでください(どちらか1回しか付きません)。読み取ってもらう間だけ表示し、撮影・共有はしないでください。</p>
        )}
        {events === null && <p className="text-sm text-red-700">読み込めませんでした。</p>}
        {events?.length === 0 && <p className="text-sm text-gray-500">対象のイベント(公開中のバドミントン・バレーボール)がありません。</p>}
        <ul className="space-y-1 text-sm">
          {events?.map((e) => (
            <li key={e.id} className="rounded border p-2">
              <span className="font-semibold">{e.title}</span> <span className="text-gray-600">({STAMP_SPORT_LABEL[e.sport]})</span>
              <div className="text-xs text-gray-600">{dateText(e.startAt)} {timeText(e.startAt)}〜 / {e.venue} / スタンプ取得 {e.taps}人</div>
              {origin && adminQrTokens(e.id) && (
                <details className="mt-2"><summary className="cursor-pointer font-semibold text-blue-800">付け忘れ用のQRを表示</summary>
                  <div className="mt-2 grid gap-4 sm:grid-cols-2">
                    {([1, 2] as const).map((n) => (
                      <div key={n} className="space-y-1">
                        <div className="font-semibold">スタンプ{n}個用</div>
                        <QrCode text={`${origin}/stamp/q/${e.id}/${n}/${adminQrTokens(e.id)![n]}`} label={`${e.title} スタンプ${n}個用のQRコード`} fullscreenTitle={`スタンプ${n}個 ${e.title}`} />
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
