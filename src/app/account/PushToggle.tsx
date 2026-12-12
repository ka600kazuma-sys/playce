"use client";
import { useEffect, useState } from "react";
import type { PushSupport } from "@/lib/domain/push";
import { api, clearSaved, detectSupport, messaging, readSaved, subscribe } from "@/lib/push/client";

// 通知の ON/OFF(この端末)。トークン・購読の処理は @/lib/push/client と共有。

export default function PushToggle({ owner }: { owner: string }) {
  const [support, setSupport] = useState<PushSupport | "checking">("checking");
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    (async () => {
      const s = detectSupport();
      let enabled = false, problem = "";
      const mine = readSaved()?.owner === owner;
      // この会員が ON にしていた端末は、開くたびに登録を更新する(トークンの更新・ログインし直しに追従)。
      if (s === "ready" && Notification.permission === "granted" && mine) {
        enabled = true; // 確認に失敗しても、保存済みの登録を OFF にできるよう ON 表示のままにする
        try { await subscribe(owner); } catch { problem = "通知の状態を確認できませんでした。時間をおいて開き直してください(OFF にすることはできます)。"; }
      }
      if (alive) { setSupport(s); setOn(enabled); setError(problem); }
    })();
    return () => { alive = false; };
  }, [owner]);

  async function turnOn() {
    setBusy(true); setError("");
    try {
      // iPhone は、ボタンを押した直後でないと許可の画面を出せないため、最初に呼ぶ。
      const p = await Notification.requestPermission();
      if (p !== "granted") { if (p === "denied") setSupport("denied"); return; }
      await subscribe(owner);
      setOn(true);
    } catch { setError("通知を ON にできませんでした。時間をおいて再度お試しください。"); }
    finally { setBusy(false); }
  }

  async function turnOff() {
    setBusy(true); setError("");
    try {
      const saved = readSaved();
      if (saved) await api("DELETE", { token: saved.token });
      clearSaved();
      setOn(false);
      // 端末側の登録も消す。失敗しても、サーバーの登録は削除済みのため届かない。
      await messaging().then(({ msg, m }) => msg.deleteToken(m)).catch(() => {});
    } catch { setError("通知を OFF にできませんでした。時間をおいて再度お試しください。"); }
    finally { setBusy(false); }
  }

  return (
    <section className="space-y-3 rounded-2xl border border-line p-4" aria-labelledby="push-title">
      <h2 id="push-title" className="font-semibold">通知を受け取る</h2>
      <p className="text-xs text-soft">開催の変更・中止などのお知らせを、この端末に通知します。設定は端末ごとです。</p>
      {support === "checking" && <p className="text-sm text-soft">確認中…</p>}
      {support === "unconfigured" && <p className="text-sm text-soft">通知機能は、まだ利用できません(準備中)。</p>}
      {support === "ios-install" && (
        <div className="space-y-1 text-sm">
          <p>ホーム画面に追加すると通知を受け取れます(iOS 16.4以上)。</p>
          <p className="text-xs text-soft">Safariの共有ボタン →「ホーム画面に追加」→ 追加したアイコンから開き、マイページで ON にしてください。ログインを求められる場合があるため、先にパスワードを設定しておくと安心です。</p>
        </div>
      )}
      {support === "unsupported" && <p className="text-sm text-soft">このブラウザでは通知を利用できません。SafariやChromeで開くか、端末のOSを更新してください(iPhoneは iOS 16.4以上)。</p>}
      {support === "denied" && <p className="text-sm text-soft">通知がブロックされています。端末やブラウザの設定で、PLAYCEの通知を許可してから開き直してください。</p>}
      {error && <p role="alert" className="rounded border border-red-400 p-3 text-sm">{error}</p>}
      {support === "ready" && (
        <button type="button" role="switch" aria-checked={on} disabled={busy} onClick={on ? turnOff : turnOn} className="w-full rounded-2xl border border-line p-3">
          {busy ? "処理中…" : on ? "通知: ON(タップで OFF)" : "通知: OFF(タップで ON)"}
        </button>
      )}
    </section>
  );
}
