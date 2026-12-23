import Link from "next/link";
import { getMember } from "@/lib/auth/member";
import { getCards, getRewards } from "@/lib/repo/stamps";
import { rewardText } from "@/lib/domain/stampticket";
import { STAMP_SPORTS, STAMP_SPORT_LABEL } from "@/lib/domain/stamps";
import { toggleStampAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "スタンプカード設定 | PLAYCE", robots: { index: false, follow: false } };

export default async function StampSettings({ searchParams }: { searchParams: Promise<{ err?: string }> }) {
  const m = await getMember();
  if (!m) {
    return (
      <main className="mx-auto max-w-md space-y-4 py-8 text-center">
        <h1 className="font-serif text-xl font-medium text-navy">スタンプカード設定</h1>
        <p className="text-sm text-soft">設定するには、ログインが必要です。</p>
        <Link href="/login?next=%2Fstamp%2Fsettings" className="block rounded-2xl bg-navy-deep p-3 font-semibold text-white">ログイン / 新規登録</Link>
      </main>
    );
  }
  const sp = await searchParams;
  const [cards, rewards] = await Promise.all([getCards(m.id), getRewards()]);
  const card = "rounded-2xl border border-line bg-surface p-4";
  return (
    <main className="mx-auto max-w-md space-y-4 py-4">
      <h1 className="font-serif text-2xl font-bold text-ink">スタンプカード設定</h1>
      <p className="text-sm text-soft">スタンプカードは、最初からONです。使わない競技は、OFFにできます。</p>
      {sp.err && <p role="alert" className="rounded border border-red-400 p-3 text-sm">変更できませんでした。時間をおいて、もう一度お試しください。</p>}
      <section className={card}>
        {STAMP_SPORTS.map((s, i) => (
          <form key={s} action={toggleStampAction} className={`flex items-center justify-between gap-3 ${i > 0 ? "mt-4 border-t border-line pt-4" : ""}`}>
            <input type="hidden" name="sport" value={s} />
            <input type="hidden" name="enabled" value={cards[s].enabled ? "0" : "1"} />
            <div>
              <div className="font-semibold">{STAMP_SPORT_LABEL[s]}</div>
              <div className="text-xs text-soft">{cards[s].enabled ? `ON ― 現在 ${cards[s].points} / 5 ポイント` : "OFF ― 自動では付きません"}</div>
            </div>
            <button role="switch" aria-checked={cards[s].enabled} aria-label={`${STAMP_SPORT_LABEL[s]}のスタンプカードを使う`}
              className={`relative h-[30px] w-[52px] shrink-0 rounded-full transition ${cards[s].enabled ? "bg-blue" : "bg-[#c9d0df]"}`}>
              <span className={`absolute top-[3px] h-6 w-6 rounded-full bg-white shadow transition-all ${cards[s].enabled ? "left-[25px]" : "left-[3px]"}`} />
            </button>
          </form>
        ))}
      </section>
      <section className={card}>
        <h2 className="mb-2 font-serif text-base font-bold">ご利用について</h2>
        <ul className="list-disc space-y-1 pl-5 text-sm">
          <li>OFFからONに戻した場合、ONにする6時間より前に終わったイベントの分は、自動では付きません。</li>
          <li>OFFの間は、自動では付きません(これまでのポイントは残ります)。</li>
          <li>ポイントは、会場で受付をして参加費の支払いが確認されると、自動で付きます(1イベント1回。参加費が0円の回は、自動では付きません)。入金が取り消された場合は、そのスタンプも戻ります。</li>
          <li>付いていないときは、主催者にお知らせください(主催者が付けることがあります)。</li>
          <li>5ポイントの次は0に戻り、1ポイント目から貯め直します。</li>
          <li>メンバーを削除すると、スタンプの記録も削除されます。</li>
        </ul>
      </section>
      <section className={card}>
        <h2 className="mb-2 font-serif text-base font-bold">特典(クーポン)</h2>
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-soft"><th className="py-1">到達</th><th>奇数周(1・3・5周目)</th><th>偶数周(2・4・6周目)</th></tr></thead>
          <tbody>
            {([3, 5] as const).map((p) => (
              <tr key={p} className="border-t border-line"><td className="py-2">{p}ポイント</td><td>{rewardText(rewards.odd[p])}</td><td>{rewardText(rewards.even[p])}</td></tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-soft">5ポイントに届くと次の周に進み、超えた分は次の周に繰り越されます。特典はクーポンとして発行され、「ポイント・クーポン」の画面で確認できます。内容は、変わることがあります。</p>
      </section>
    </main>
  );
}
