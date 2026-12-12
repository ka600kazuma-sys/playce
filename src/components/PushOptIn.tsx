"use client";
import { useEffect, useState } from "react";
import { OPTIN_KEY, optinView, parseOptinRecord, type OptinChoice, type OptinView } from "@/lib/domain/push";
import { detectSupport, isSubscribedHere, subscribe } from "@/lib/push/client";

// 初回の案内「開催のお知らせを受け取りますか?」。トップ(/)に、ログイン中の参加者へだけ出す。
// どの選択でも、この端末では二度と出さない(localStorage の OPTIN_KEY。サーバーには何も送らない)。
const remember = (choice: OptinChoice) => { try { localStorage.setItem(OPTIN_KEY, JSON.stringify({ choice, at: Date.now() })); } catch { /* 保存できなくても動作は続ける */ } };

export default function PushOptIn({ owner, path }: { owner: string; path: string }) {
  const [view, setView] = useState<OptinView>("none");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    (async () => { // 端末の状態は、画面を開いたあとでしか分からない(サーバー描画には出さない)
      let dismissed = false;
      try { dismissed = parseOptinRecord(localStorage.getItem(OPTIN_KEY)) !== null; } catch { dismissed = true; } // 記録を読めない端末では、しつこく出さない
      const support = detectSupport(), subscribed = isSubscribedHere(owner);
      // ON 済みの端末は、トップを開いたときも登録を更新する(ログインし直しのあとも、いまのログインに紐づけ直して届くようにする。マイページを開いたときと同じ処理)。
      if (support === "ready" && subscribed) subscribe(owner).catch(() => {});
      const v = optinView({ loggedIn: true, path, support, subscribed, dismissed });
      if (alive) setView(v);
    })();
    return () => { alive = false; };
  }, [owner, path]);

  if (view === "none") return null;
  const later = () => { remember("later"); setView("none"); };

  async function turnOn() {
    setBusy(true); setError("");
    try {
      // iPhone は、ボタンを押した直後でないと許可の画面を出せないため、最初に呼ぶ。
      const p = await Notification.requestPermission();
      if (p === "denied") { remember("later"); setView("none"); return; } // 拒否も選択のひとつ。二度と出さない
      if (p !== "granted") { setError("許可の確認が完了しませんでした。もう一度お試しください。"); return; } // 画面を閉じただけ。選択は未確定
      await subscribe(owner);
      remember("on"); setView("none");
    } catch {
      // 許可は済んだが登録に失敗(通信など)。案内は残し、この場で再試行できる。「あとで」で閉じれば二度と出ない。マイページの通知スイッチからも設定できる。
      setError("通知を ON にできませんでした。もう一度お試しいただくか、あとからマイページで設定してください。");
    } finally { setBusy(false); }
  }

  return (
    <section aria-labelledby="optin-title" className="mt-3 space-y-2 rounded-2xl border border-line bg-tint p-4">
      <h2 id="optin-title" className="font-semibold">開催のお知らせを受け取りますか?</h2>
      {view === "ask" ? (
        <>
          <p className="text-sm">新しい開催の追加や、開催の変更・中止などを、この端末にお知らせします。</p>
          <p className="text-xs text-soft">あとからマイページでも変更できます。</p>
        </>
      ) : (
        <>
          <p className="text-sm">iPhone・iPad では、ホーム画面に追加すると通知を受け取れます(iOS 16.4以上)。</p>
          <p className="text-xs text-soft">Safariの共有ボタン →「ホーム画面に追加」→ 追加したアイコンから開き、マイページで通知を ON にしてください。</p>
        </>
      )}
      {error && <p role="alert" className="rounded border border-red-400 bg-white p-2 text-sm">{error}</p>}
      <div className="flex gap-2 pt-1">
        {view === "ask" && <button type="button" disabled={busy} onClick={turnOn} className="min-h-11 flex-1 rounded-2xl bg-navy px-4 font-semibold text-white disabled:opacity-60">{busy ? "処理中…" : "通知をONにする"}</button>}
        <button type="button" disabled={busy} onClick={later} className={`min-h-11 rounded-2xl border border-line bg-white px-4 ${view === "ask" ? "" : "flex-1"}`}>{view === "ask" ? "あとで" : "閉じる"}</button>
      </div>
    </section>
  );
}
