"use client";
import { useEffect, useState } from "react";
import { OPTOUT_KEY } from "@/lib/analytics/ga";
import { gaId } from "@/lib/analytics/client";

/** アクセス解析を、この端末・ブラウザで止める/再開するスイッチ(端末に保存。サーバーには何も送らない)。 */
export function AnalyticsOptOut() {
  const [off, setOff] = useState<boolean | null>(null);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- ブラウザの保存値は、描画後でないと読めない(サーバー描画との食い違いを避ける)
  useEffect(() => { try { setOff(localStorage.getItem(OPTOUT_KEY) === "1"); } catch { setOff(false); } }, []);
  if (!gaId()) return <p className="text-sm text-soft">現在、アクセス解析は使っていません。</p>;
  const set = (v: boolean) => {
    try { if (v) localStorage.setItem(OPTOUT_KEY, "1"); else localStorage.removeItem(OPTOUT_KEY); } catch { /* 保存できない設定のブラウザでは、変更できない */ }
    if (v) (window as unknown as Record<string, unknown>)[`ga-disable-${gaId()}`] = true; // 止めるときだけ(再開は、次に開いたページから。送信停止フラグは常に true のまま、送るときだけ外す設計)
    setOff(v);
  };
  return (
    <div className="space-y-2 rounded-2xl border border-line p-3" data-testid="ga-optout">
      <p className="text-sm">この端末でのアクセス解析: <strong>{off === null ? "確認中" : off ? "停止中" : "利用中"}</strong></p>
      <button type="button" onClick={() => set(!off)} disabled={off === null} className="rounded border border-line px-4 py-2 text-sm font-semibold">{off ? "アクセス解析を再開する" : "アクセス解析を止める"}</button>
      <p className="text-xs text-soft">ブラウザの「トラッキング拒否(DNT)」「Global Privacy Control」が有効なときも、自動で止まります。</p>
    </div>
  );
}
