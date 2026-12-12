"use client";
import { useEffect, useState } from "react";
import { IMG_H, IMG_W, renderCalendarSvg } from "@/lib/domain/calendarImageSvg";
import { calendarImageFileName, type ImgEvent } from "@/lib/domain/calendarImage";

async function svgToPng(svg: string): Promise<Blob> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("SVG image could not be loaded"));
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
  const canvas = document.createElement("canvas");
  canvas.width = IMG_W;
  canvas.height = IMG_H;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas context unavailable");
  context.drawImage(img, 0, 0, IMG_W, IMG_H);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("PNG encoding failed")), "image/png");
  });
}

const isIOS = () => /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

type Preview = { file: File; url: string; label: string; canShare: boolean; ios: boolean };

export function CalendarImageButton({ year, month, events }: { year: number; month: number; events: ImgEvent[] }) {
  const [busy, setBusy] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [msg, setMsg] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const previewUrl = preview?.url;
  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, [previewUrl]);

  async function save() {
    setBusy(true);
    setMsg("");
    try {
      const name = calendarImageFileName(year, month);
      const blob = await svgToPng(renderCalendarSvg(year, month, events));
      const file = new File([blob], name, { type: "image/png" });
      const ios = isIOS();
      const canShare = (ios || /Android/i.test(navigator.userAgent)) &&
        typeof navigator.share === "function" && navigator.canShare?.({ files: [file] }) === true;
      const url = URL.createObjectURL(blob);
      if (ios || canShare) {
        setPreview({ file, url, label: `${year}年${month}月のカレンダー`, canShare, ios });
        return;
      }
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setMsg(`${name} のダウンロードを開始しました。`);
    } catch {
      setMsg("画像を作れませんでした。もう一度お試しください。");
    } finally {
      setBusy(false);
    }
  }

  async function share(image: Preview) {
    setSharing(true);
    try {
      // Call share directly from the preview tap, after PNG generation has finished.
      await navigator.share({ files: [image.file], title: image.label });
    } catch (error) {
      if ((error as Error).name !== "AbortError") {
        setPreview((current) => current?.url === image.url ? { ...current, canShare: false } : current);
      }
    } finally {
      setSharing(false);
    }
  }

  return (
    <div className="mt-3">
      <button type="button" onClick={save} disabled={busy} className="min-h-11 rounded-full border border-blue px-4 py-2 text-sm text-blue disabled:opacity-60">{busy ? "画像を作成中…" : "カレンダー画像を保存"}</button>
      {msg && <p role="status" className="mt-1 text-xs text-soft">{msg}</p>}
      {preview && (
        <div role="dialog" aria-modal="true" aria-label="カレンダー画像" className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4" onClick={() => setPreview(null)} onKeyDown={(event) => { if (event.key === "Escape") setPreview(null); }}>
          <div className="max-h-full w-full max-w-3xl overflow-auto rounded-2xl bg-white p-3" onClick={(event) => event.stopPropagation()}>
            {preview.ios && <p className="mb-2 text-sm">画像を<strong>長押し</strong>して「“写真”に追加」を選ぶと保存できます。</p>}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={preview.url} alt={preview.label} className="w-full" />
            {preview.canShare && <button type="button" disabled={sharing} onClick={() => share(preview)} className="mt-2 min-h-11 w-full rounded-xl border border-blue">画像を共有</button>}
            {!preview.ios && <a href={preview.url} download={preview.file.name} className="mt-2 grid min-h-11 place-items-center rounded-xl border border-line">画像をダウンロード</a>}
            <button type="button" onClick={() => setPreview(null)} className="mt-2 min-h-11 w-full rounded-xl border border-line">閉じる</button>
          </div>
        </div>
      )}
    </div>
  );
}
