import { HEARD_FROM, HEARD_FROM_LABEL, HEARD_FROM_QUESTION } from "@/lib/domain/attribution";

// 申込フォームの任意の1問。初期値は「回答しない」(集計では不明)。value を渡すと制御コンポーネントになる。
export function HeardFromField({ value, onChange }: { value?: string; onChange?: (v: string) => void }) {
  return (
    <label className="block space-y-1 text-sm">
      <span className="font-semibold">{HEARD_FROM_QUESTION}</span>
      <select name="heardFrom" className="block w-full rounded border p-3 text-base" {...(onChange ? { value, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => onChange(e.target.value) } : { defaultValue: "" })}>
        <option value="">回答しない</option>
        {HEARD_FROM.map((v) => <option key={v} value={v}>{HEARD_FROM_LABEL[v]}</option>)}
      </select>
      <span className="block text-xs text-gray-600">主催者と受付担当者だけが見られ、集計に使います。ほかの参加者には表示されません。</span>
    </label>
  );
}
