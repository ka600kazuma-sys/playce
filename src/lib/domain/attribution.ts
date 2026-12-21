// 流入元(申込時の任意回答)と、初参加・参加済み(受付での任意の印)の集計。画面・保存に依存しない純粋関数。
// どちらも主催者向けの情報で、公開画面・参加者向けの応答には含めない。

export const HEARD_FROM = ["instagram", "jimoty", "flyer", "friend", "search", "other"] as const;
export type HeardFrom = (typeof HEARD_FROM)[number];
export const HEARD_FROM_LABEL: Record<HeardFrom, string> = { instagram: "Instagram", jimoty: "ジモティー", flyer: "チラシ", friend: "友人", search: "検索", other: "その他" };
export const HEARD_FROM_QUESTION = "PLAYCEを何で知りましたか？（任意）";
// 任意の回答のため、知らない値・未回答は「不明(null)」にして、申込は通す。
export const parseHeardFrom = (v: unknown): HeardFrom | null => HEARD_FROM.find((x) => x === v) ?? null;

// absent = 申込全体は受付済みだが、この人は来ていない(受付は申込単位のため、1人ずつ外せるようにする)。
export type Visit = "first" | "returning" | "absent";
export const parseVisit = (v: unknown): Visit | null => (v === "first" || v === "returning" || v === "absent" ? v : null);
// 同行者の印は、名前と「同じ名前の中の何番目か」で持つ(申込の変更で並びが変わっても、別の人に移らない)。
export type CompanionVisit = { name: string; n: number; visit: Visit };
const occurrence = (members: string[], i: number) => members.slice(0, i).filter((m) => m === members[i]).length;

export type VisitFields = { members: string[]; repVisit?: unknown; companionVisits?: CompanionVisit[] };
// 同行者の変更時: 人数が変わった名前の印は捨てる(消した人の印が、あとで足した同じ名前の別の人に付かないように)。
export function keepCompanionVisits(before: string[], after: string[], marks: CompanionVisit[]): CompanionVisit[] {
  const count = (list: string[], name: string) => list.filter((m) => m === name).length;
  return marks.filter((c) => count(before, c.name) === count(after, c.name));
}

// index 0 = 代表者、1以降 = 同行者(members[index-1])。
export function visitOf(r: VisitFields, index: number): Visit | null {
  if (index === 0) return parseVisit(r.repVisit);
  const i = index - 1, name = r.members[i], n = occurrence(r.members, i);
  return parseVisit(r.companionVisits?.find((c) => c.name === name && c.n === n)?.visit);
}
export function withCompanionVisit(r: VisitFields, index: number, visit: Visit | null): CompanionVisit[] {
  const i = index - 1, name = r.members[i], n = occurrence(r.members, i);
  const rest = (r.companionVisits ?? []).filter((c) => !(c.name === name && c.n === n));
  return visit ? [...rest, { name, n, visit }] : rest;
}

export type AttributionRow = VisitFields & {
  nickname: string; appliedName?: string; memberId?: string | null; status: string; checkedIn?: boolean; createdAt: number; heardFrom?: unknown;
};
export type AttributionSummary = {
  people: number;            // 申込の人数(取消・期限切れを除き、重複をまとめた後)
  unknownSource: number;     // うち流入元が不明
  applied: number;           // Instagram経由の申込人数
  appliedCompanions: number; // うち同行者
  appliedWaiting: number;    // うちキャンセル待ち・繰上げ回答待ち
  arrivedFirst: number;      // Instagram経由で、来場した初参加の人数
  arrivedReturning: number;  // Instagram経由で来場した、参加済みの人数
  arrivedUnmarked: number;   // Instagram経由で来場し、初参加かどうかが未入力の人数
};

const nameKey = (s: string) => s.normalize("NFKC").replace(/\s+/g, "").toLowerCase();
type Person = { rep: boolean; own: HeardFrom | null; inherited: HeardFrom | null; confirmed: boolean; arrived: boolean; visits: Set<Visit> };

// 1つの開催の集計。同じ人は1回だけ数える:
//  ・代表者: 会員は会員ID、会員でない人はニックネーム(全角半角・大文字小文字・空白の違いは同じ)。同じニックネームの会員がいれば、その会員。
//  ・同行者: ほかの申込の代表者と同じ名前なら、その人。それ以外は「誰の同行者か+名前」(別の代表者の同じ名前は、別の人)。
// 流入元は、本人が代表者として答えたものを優先し、なければ同行した申込の回答(申込の早い順)。
// 名前の照合は、改名で過去の集計が変わらないように、申込に保存された名前(appliedName)で行う。
// 来場と印は、受付済みの申込のものだけを使う。欠席の印がある申込では、その人は来場していない扱い。
export function summarizeAttribution(rows: AttributionRow[]): AttributionSummary {
  const live = rows.filter((r) => r.status === "confirmed" || r.status === "offered" || r.status === "waitlisted")
    .sort((a, b) => a.createdAt - b.createdAt);
  const people = new Map<string, Person>();
  const nameOf = (r: AttributionRow) => nameKey(r.appliedName ?? r.nickname);
  const memberByName = new Map(live.filter((r) => r.memberId).map((r) => [nameOf(r), `m:${r.memberId}`]));
  const repKey = (r: AttributionRow) => (r.memberId ? `m:${r.memberId}` : memberByName.get(nameOf(r)) ?? `n:${nameOf(r)}`);
  const repByName = new Map(live.map((r) => [nameOf(r), repKey(r)]));
  const add = (key: string, r: AttributionRow, index: number) => {
    const p = people.get(key) ?? { rep: false, own: null, inherited: null, confirmed: false, arrived: false, visits: new Set<Visit>() };
    people.set(key, p);
    const source = parseHeardFrom(r.heardFrom);
    if (index === 0) { p.rep = true; p.own ??= source; } else p.inherited ??= source;
    if (r.status !== "confirmed") return;
    p.confirmed = true;
    const v = visitOf(r, index);
    if (!r.checkedIn || v === "absent") return;
    p.arrived = true;
    if (v) p.visits.add(v);
  };
  for (const r of live) {
    const rep = repKey(r);
    add(rep, r, 0);
    r.members.forEach((name, i) => {
      // 同じ申込に同じ名前が2人以上いれば別の人。代表者にまとめるのは1人目だけ。
      const n = r.members.slice(0, i).filter((m) => nameKey(m) === nameKey(name)).length;
      const other = n === 0 ? repByName.get(nameKey(name)) : undefined;
      add(other && other !== rep ? other : `c:${rep}:${nameKey(name)}:${n}`, r, i + 1);
    });
  }
  const all = [...people.values()];
  const source = (p: Person) => p.own ?? p.inherited;
  const ig = all.filter((p) => source(p) === "instagram");
  // 印が食い違う場合は「参加済み」にする(初参加を多く数えない)。
  const visit = (p: Person): Visit | null => (p.visits.has("returning") ? "returning" : p.visits.has("first") ? "first" : null);
  const arrived = ig.filter((p) => p.arrived);
  return {
    people: all.length,
    unknownSource: all.filter((p) => source(p) === null).length,
    applied: ig.length,
    appliedCompanions: ig.filter((p) => !p.rep).length,
    appliedWaiting: ig.filter((p) => !p.confirmed).length,
    arrivedFirst: arrived.filter((p) => visit(p) === "first").length,
    arrivedReturning: arrived.filter((p) => visit(p) === "returning").length,
    arrivedUnmarked: arrived.filter((p) => visit(p) === null).length,
  };
}

// 「次回の開催」(/next): これから始まる公開中の回を、競技ごとに開始の早い順で。
export const NEXT_SPORTS = ["badminton", "volleyball"] as const;
export function nextEvents<T extends { sport: string; status: string; startAt: string }>(events: T[], sport: string, now: number, limit = 3): T[] {
  return events.filter((e) => e.sport === sport && e.status === "published" && new Date(e.startAt).getTime() > now)
    .sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime()).slice(0, limit);
}
