import Link from "next/link";
import { requireOwner } from "@/lib/auth/session";
import { AUDIT_CATEGORIES, listAudit, type AuditCategory } from "@/lib/repo/adminAudit";

export const dynamic = "force-dynamic";
const PAGE = 500;
const time = (at: number) => new Date(at).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" });

// 操作履歴(全ての操作ができる人のみ)。画面には役割名を出さず、名前だけ。新しい順に500件ずつ読み、その中を実行者・種類で絞り込む。編集・削除はできない。
export default async function AuditPage({ searchParams }: { searchParams: Promise<{ actor?: string; category?: string; before?: string }> }) {
  await requireOwner(); // 金額が含まれるため、主催者だけ
  const { actor = "", category = "", before } = await searchParams;
  const all = await listAudit(Number(before) || undefined, PAGE);
  const actors = [...new Set([...all.map((e) => e.actor), ...(actor ? [actor] : [])])].sort();
  const rows = all.filter((e) => (!actor || e.actor === actor) && (!category || e.category === category));
  const older = all.length === PAGE ? `/admin/audit?${new URLSearchParams({ actor, category, before: String(all[all.length - 1].at) })}` : "";
  const select = "mt-1 block rounded border p-2 text-base";
  return (
    <main className="space-y-4">
      <h1 className="text-xl font-bold">操作履歴</h1>
      <form className="flex flex-wrap items-end gap-3 text-sm">
        <label>実行者
          <select name="actor" defaultValue={actor} className={select}>
            <option value="">すべて</option>
            {actors.map((a) => <option key={a}>{a}</option>)}
          </select>
        </label>
        <label>種類
          <select name="category" defaultValue={category} className={select}>
            <option value="">すべて</option>
            {Object.entries(AUDIT_CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <button className="rounded border px-4 py-2 font-semibold">絞り込む</button>
      </form>
      <ul className="divide-y text-sm">
        {rows.map((e) => (
          <li key={e.id} className="py-2">
            <p className="text-xs">{time(e.at)}・{AUDIT_CATEGORIES[e.category as AuditCategory] ?? e.category}・<strong>{e.actor}</strong></p>
            <p className="break-words">{e.text}</p>
          </li>
        ))}
      </ul>
      {rows.length === 0 && <p className="text-sm">この範囲に、該当する記録はありません。</p>}
      <p className="flex gap-4 text-sm">
        {before && <Link href="/admin/audit" className="underline">最新に戻る</Link>}
        {older && <Link href={older} className="underline">さらに前の記録</Link>}
      </p>
    </main>
  );
}
