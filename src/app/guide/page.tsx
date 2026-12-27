import Link from "next/link";

export const metadata = { title: "はじめての方へ | PLAYCE", description: "PLAYCEのイベントに初めて参加する方への案内。申込方法・持ち物・参加費・当日の流れ・キャンセル。" };

// 書くのは、このアプリの動きとして確認できることだけ。貸出・支払い方法・キャンセル料などの運用は、主催者の確認前に断定しない。
const card = "space-y-2 rounded-2xl border border-line p-4";
const h2 = "font-serif text-lg font-semibold text-navy";
const link = "font-semibold text-blue underline";

export default function GuidePage() {
  return (
    <main className="mx-auto max-w-2xl space-y-3 py-4">
      <h1 className="font-serif text-xl font-medium text-navy">はじめての方へ</h1>
      <p className="text-sm">PLAYCEは、バドミントンやバレーボールなどのスポーツイベントを開催しています。開催の日時・会場・参加費は、<Link href="/" className={link}>カレンダー</Link>で確認できます。</p>

      <section className={card}>
        <h2 className={h2}>1人で参加する</h2>
        <p className="text-sm">1人から申し込めます(同行者の追加は任意です)。申込に必要なのはニックネームです。本名は使わないでください。</p>
        <ul className="list-disc space-y-1 pl-5 text-sm">
          <li><strong>アカウントなしで申し込む</strong>: メールアドレス・電話番号・パスワードは不要です。申込後に表示される「予約確認・キャンセル用リンク」を保存してください。</li>
          <li><strong>会員で申し込む</strong>: ニックネームとパスワードで登録します。自分の参加予定の確認、スタンプカード、通知の設定が使えます。満員のときは、キャンセル待ちに登録できます。</li>
        </ul>
      </section>

      <section className={card}>
        <h2 className={h2}>持ち物</h2>
        <p className="text-sm">開催ごとの詳細に「持ち物」の欄がある場合は、そちらを確認してください。記載がない場合や、道具の貸し出しについては、<Link href="/contact" className={link}>主催者に確認</Link>してください。</p>
      </section>

      <section className={card}>
        <h2 className={h2}>参加費の支払い</h2>
        <p className="text-sm">参加費は開催ごとに異なり、各開催の詳細に表示しています。参加費は、主催者にお支払いください。支払い方法やタイミングが分からないときは、主催者に確認してください。</p>
      </section>

      <section className={card}>
        <h2 className={h2}>当日の流れ</h2>
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          <li>開催の詳細で、日時と会場を確認して向かいます。会場名を押すと地図が開きます。</li>
          <li>会場で受付をします。受付用のタグやQRコードが案内された場合は、開始の2時間前から終了の1時間後まで読み取れます。分からないときは、主催者に声をかけてください。</li>
          <li>参加費を主催者にお支払いください。</li>
          <li>試合の組み合わせがある開催では、参加番号が配られます(会員の申込は、開始の1時間前から画面で確認できます)。</li>
        </ol>
      </section>

      <section className={card}>
        <h2 className={h2}>キャンセル</h2>
        <ul className="list-disc space-y-1 pl-5 text-sm">
          <li>開始前まで、画面からキャンセルできます。</li>
          <li>会員の方: <Link href="/me" className={link}>自分の参加予定</Link>から。</li>
          <li>アカウントなしで申し込んだ方: 申込後に保存した「予約確認・キャンセル用リンク」から。</li>
          <li>タグ・QRで受付したあとや、開始後は、画面からはキャンセルできません。<Link href="/contact" className={link}>主催者に連絡</Link>してください。</li>
        </ul>
      </section>

      <p className="text-sm">ほかに分からないことは、<Link href="/contact" className={link}>主催者への連絡</Link>から聞けます(ログインは不要です)。</p>
      <p><Link href="/next" className="grid min-h-[52px] place-items-center rounded-2xl bg-navy-deep text-lg font-semibold text-white">次回の開催を見る</Link></p>
    </main>
  );
}
