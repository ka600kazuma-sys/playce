"use client";

import { useFormStatus } from "react-dom";

/**
 * 申し込みボタン(UI/UXアニメーション試作)。
 * - 押す: 少し沈んで跳ね返る押し心地(active で縮む)
 * - 送信中: スピナー+「送信中…」で二重押しを止める
 * - 完了: SuccessCheck のチェックが描かれてポンッと出る
 * 動きの実体は globals.css の .apply-btn 系。prefers-reduced-motion では止まる。
 */
export function ApplyButton({
  label = "申し込む",
  sending = false,
  disabled = false,
}: {
  label?: string;
  sending?: boolean;
  disabled?: boolean;
}) {
  const busy = sending;
  return (
    <button
      type="submit"
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      data-state={busy ? "sending" : disabled ? "disabled" : "idle"}
      className="apply-btn"
    >
      <span className="apply-btn__shine" aria-hidden="true" />
      {busy ? (
        <span className="apply-btn__inner">
          <span className="apply-btn__spinner" aria-hidden="true" />
          送信中<span className="apply-btn__dots" aria-hidden="true"><span>.</span><span>.</span><span>.</span></span>
        </span>
      ) : (
        <span className="apply-btn__inner">{label}</span>
      )}
    </button>
  );
}

/** 会員申込フォーム(server action)用。送信中は自動でスピナー表示+二重押し防止。 */
export function ApplySubmitButton({ label = "申し込む" }: { label?: string }) {
  const { pending } = useFormStatus();
  return <ApplyButton label={label} sending={pending} />;
}

/** 申し込み完了のチェック。円とチェックが描かれて、最後に小さく跳ねる。 */
export function SuccessCheck() {
  return (
    <span className="apply-success" aria-hidden="true">
      <svg viewBox="0 0 52 52" className="apply-success__svg">
        <circle className="apply-success__circle" cx="26" cy="26" r="24" fill="none" />
        <path className="apply-success__check" fill="none" d="M14 27l8 8 16-17" />
      </svg>
      <span className="apply-success__ring" />
    </span>
  );
}
