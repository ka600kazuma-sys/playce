// 受付・会計の計算(画面・保存に依存しない)。金額は円の整数。
// ops は、運営画面で付ける1人ごとの調整(主催者・特別枠・免除・個別の参加費など)。無ければ全員が申込時の料金。
export type PersonOps = { host?: boolean; special?: boolean; exempt?: boolean; excluded?: boolean; feeYen?: number; name?: string };
export type FeeBase = { partySize: number; feeYen: number; members?: string[]; ops?: Record<string, PersonOps> };
export type RegMoney = FeeBase & { paidYen: number };

// 1人ごとのキー。0=代表者("rep")、1以降=同行者。同行者は「名前+同じ名前の中の何番目か」で持つ(並びが変わっても別の人に移らない)。
export function personKey(members: string[] | undefined, index: number): string {
  if (index === 0) return "rep";
  const list = members ?? [], name = list[index - 1] ?? "";
  return `c:${list.slice(0, index - 1).filter((m) => m === name).length}:${name}`;
}
export function personFee(r: FeeBase, index: number): number {
  const o = r.ops?.[personKey(r.members, index)];
  return o?.host || o?.exempt || o?.excluded ? 0 : o?.feeYen ?? r.feeYen;
}
// 受付画面で「1人あたりの料金」を決め直すとき(クーポンを含む)は、運営画面の個別額を外す(主催者・免除などの印は残す)。
export function withoutFeeOverrides(ops: FeeBase["ops"]): FeeBase["ops"] {
  return ops && Object.fromEntries(Object.entries(ops).map(([k, o]) => [k, JSON.parse(JSON.stringify({ ...o, feeYen: undefined })) as PersonOps]));
}
export function amountDue(r: FeeBase) {
  if (!r.ops) return r.partySize * r.feeYen;
  let n = 0;
  for (let i = 0; i < r.partySize; i++) n += personFee(r, i);
  return n;
}
export const balance = (r: RegMoney) => amountDue(r) - r.paidYen;

// 予定額(申込時の料金×人数)と入金実績は分けて集計する。
export function totals(rows: (RegMoney & { counts: boolean })[]) {
  let expected = 0, received = 0;
  for (const r of rows) {
    if (r.counts) expected += amountDue(r);
    received += r.paidYen;
  }
  return { expected, received, outstanding: expected - received };
}

// ニックネーム(代表者・同行者)の部分一致検索。全角/半角・大文字小文字を区別しない。
export const norm = (s: string) => s.normalize("NFKC").toLowerCase();
export function matches(q: string, names: string[]) {
  const n = norm(q.trim());
  return n === "" || names.some((x) => norm(x).includes(n));
}

// CSV の式インジェクション対策(= + - @ で始まるセルを無効化)とクォート。
export function csvCell(v: string | number): string {
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}
