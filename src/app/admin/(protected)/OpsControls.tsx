"use client";
// 運営画面の小さな操作部品(選んだらすぐ送る・削除前の確認)。権限と入力の確認はサーバー側で行う。
export function AutoSelect(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} onChange={(e) => e.currentTarget.form?.requestSubmit()} />;
}
export function AutoCheck(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input type="checkbox" {...props} onChange={(e) => e.currentTarget.form?.requestSubmit()} />;
}
export function ConfirmButton({ message, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { message: string }) {
  return <button {...props} onClick={(e) => { if (!window.confirm(message)) e.preventDefault(); }} />;
}
