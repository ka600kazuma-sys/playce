import Link from "next/link";
import { AnalyticsOptOut } from "@/components/AnalyticsOptOut";

export const metadata = {
  title: "プライバシー・アクセス解析 | PLAYCE",
  description: "PLAYCEのアクセス解析(Google アナリティクス 4)で取得する情報・取得しない情報・停止方法。",
  alternates: { canonical: "/privacy" },
};

// アクセス解析の説明ページ。公式HP(playce-e1455.web.app/privacy/)と同じ内容にそろえる。
export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-2xl space-y-5 p-4 text-sm leading-relaxed">
      <Link href="/" className="text-sm">← カレンダーに戻る</Link>
      <h1 className="font-serif text-xl font-medium text-navy">プライバシー・アクセス解析</h1>
      <section className="space-y-2"><h2 className="font-semibold">アクセス解析について</h2>
        <p>PLAYCEの公式ホームページと、このアプリ(開催カレンダー・参加申込ページ)では、利用状況を知り、使いやすくするために、Google LLC の「Google アナリティクス 4」を使っています。計測が有効でリンク情報を引き継げる場合、2つのサイトの利用を同じ訪問として数えます（クロスドメイン計測）。</p>
        <p>Cookie(ブラウザに保存される小さなデータ。<code>_ga</code> など)を使って、同じブラウザからの訪問を区別します。</p></section>
      <section className="space-y-2"><h2 className="font-semibold">取得する情報</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>どのページを見たか(ページの場所と表示回数)、どこから来たか(参照元のサイト名・リンクに付けた <code>utm_</code> の値のうち、あらかじめ登録したもの)、アプリ内の直前の計測対象ページ</li>
          <li>開催の詳細ページの閲覧、「参加申込」ボタンの押下、申込フォームの表示・入力開始、申込の完了(いずれも、開催のIDと競技、会員/ゲストの区別、押したボタンの位置、申込の状態(確定/キャンセル待ち)だけ)。申込確認画面ではページ表示を数えず、新規登録直後に申込完了だけを計測します</li>
          <li>ブラウザ・端末の種類、おおまかな地域などの、Google アナリティクスが標準で取得する情報(IPアドレスは保存されません)</li>
        </ul></section>
      <section className="space-y-2"><h2 className="font-semibold">取得しない情報</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>ニックネーム・同行者の名前・メールアドレス・電話番号・パスワードなど、入力した内容</li>
          <li>ログイン中の会員の情報、管理画面・メッセージ・スタンプカード・マイページの利用(これらのページでは、アクセス解析を動かしません)</li>
          <li>予約確認用リンク・管理用リンクなど、本人だけが使うURL(これらのページでは、アクセス解析を動かしません)</li>
          <li>広告のための情報(Google シグナル・広告のパーソナライズは使いません)</li>
        </ul></section>
      <section className="space-y-2"><h2 className="font-semibold">情報の使い道と送り先</h2>
        <p>集めた情報は、PLAYCEの運営(集客の改善・ページの改善)のためだけに使います。データは Google LLC(米国を含む海外のサーバー)で処理されます。Google社での扱いは、<a href="https://policies.google.com/technologies/partner-sites?hl=ja" target="_blank" rel="noopener noreferrer" className="underline">Google のポリシー</a>をご覧ください。</p></section>
      <section className="space-y-2"><h2 className="font-semibold">停止する方法</h2>
        <p>下のスイッチで、この端末・ブラウザでの計測を止められます。あわせて、ブラウザの設定で Cookie を無効にしても止められます。止めても、PLAYCEの機能はそのまま使えます。</p>
        <AnalyticsOptOut /></section>
      <section className="space-y-2"><h2 className="font-semibold">申込時の情報の扱い</h2>
        <p>申込で入力する情報の扱いは、<a href="https://playce-e1455.web.app/#privacy" className="underline">公式ホームページの「申込時の情報の扱い」</a>をご覧ください。</p>
        <p>ご不明な点は、<Link href="/contact" className="underline">主催者へのお問い合わせ</Link>から。</p></section>
    </main>
  );
}
