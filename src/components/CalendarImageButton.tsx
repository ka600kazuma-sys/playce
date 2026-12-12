"use client";
import { useEffect, useState } from "react";
import { IMG_H, IMG_W, renderCalendarSvg } from "@/lib/domain/calendarImageSvg";
import { calendarImageFileName, type ImgEvent } from "@/lib/domain/calendarImage";

// 表示中の月をポスター画像(PNG)にして保存する。主催者だけに表示(画像の内容は公開イベントのみ)。
// 保存の流れ: ①スマホ(iPhone/Android)で共有シートが使えれば「画像を共有→写真に保存」 ②PCはダウンロード
// ③iPhoneで共有シートが使えないときは、画像を画面に表示して長押しで保存してもらう。
function svgToPng(svg: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = IMG_W; c.height = IMG_H;
      const g = c.getContext("2d");
      if (!g) return reject(new Error("canvas"));
      g.drawImage(img, 0, 0, IMG_W, IMG_H);
      c.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob"))), "image/png");
    };
    img.onerror = () => reject(new Error("svg"));
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

const isTouchDevice = () => /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isIOS = () => /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

export function CalendarImageButton({ year, month, events }: { year: number; month: number; events: ImgEvent[] }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  async function save() {
    setBusy(true); setMsg("");
    try {
      const name = calendarImageFileName(year, month);
      const blob = await svgToPng(renderCalendarSvg(year, month, events));
      const file = new File([blob], name, { type: "image/png" });
      if (isTouchDevice() && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], title: `${year}年${month}月のカレンダー` }); setMsg("共有メニューから「画像を保存」を選んでください。"); return; }
        catch (e) { if ((e as Error).name === "AbortError") return; /* 共有に失敗したら、下の方法へ */ }
      }
      const url = URL.createObjectURL(blob);
      if (isIOS()) { setPreview(url); return; } // iPhone/iPad: 長押し保存
      const a = document.createElement("a");
      a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setMsg(`${name} を保存しました(ダウンロードフォルダ)。`);
    } catch {
      setMsg("画像を作れませんでした。もう一度お試しください。");
    } finally { setBusy(false); }
  }

  return (
    <div className="mt-3">
      <button type="button" onClick={save} disabled={busy} className="min-h-11 rounded-full border border-blue px-4 py-2 text-sm text-blue disabled:opacity-60">{busy ? "画像を作成中…" : "カレンダー画像を保存"}</button>
      {msg && <p role="status" className="mt-1 text-xs text-soft">{msg}</p>}
      {preview && (
        <div role="dialog" aria-modal="true" aria-label="カレンダー画像" className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4" onClick={() => setPreview(null)}>
          <div className="max-h-full w-full max-w-3xl overflow-auto rounded-2xl bg-white p-3" onClick={(e) => e.stopPropagation()}>
            <p className="mb-2 text-sm">画像を<strong>長押し</strong>して「“写真”に追加」を選ぶと保存できます。</p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={preview} alt={`${year}年${month}月のカレンダー`} className="w-full" />
            <button type="button" onClick={() => setPreview(null)} className="mt-2 min-h-11 w-full rounded-xl border border-line">閉じる</button>
          </div>
        </div>
      )}
    </div>
  );
}
