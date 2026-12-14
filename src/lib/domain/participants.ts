// 公開する「参加表明」の一覧(誰でも見られる)。出してよいのは、参加が確定した申込の代表者のニックネームだけ。
// 同行者の名前・キャンセル待ち・取消済み・トークン・ブラウザ識別・金額は出さない。主催者が隠した人の名前は出さない(人数には含める)。
export type PartRow = { nickname: string; partySize: number; status: string; publicHidden?: boolean; createdAt: number; photoKey?: string | null; source?: string };
// 申込元ラベル。ゲストWeb予約(source=guest_web)と、タグ受付のニックネームのみ(tag_guest)は「Web」、それ以外(アプリ会員の申込・主催者の追加など)は「アプリ」。同行者は代表者の申込の元に従う。
export type Origin = "web" | "app";
export const originOf = (source: string | undefined): Origin => (source === "guest_web" || source === "tag_guest" ? "web" : "app");
export const ORIGIN_LABEL: Record<Origin, string> = { web: "Web", app: "アプリ" };
// photos は names と同じ順の、公開用の写真キー(写真を出すと本人が選んだ人だけ。いなければ null)。キーからメンバーは分からない。
export type PublicParticipants = { names: string[]; total: number; photos: (string | null)[]; origins: Origin[] };

export function toPublicParticipants(rows: PartRow[]): PublicParticipants {
  const confirmed = rows.filter((r) => r.status === "confirmed").sort((a, b) => a.createdAt - b.createdAt);
  const shown = confirmed.filter((r) => r.publicHidden !== true); // 隠した人は、名前も写真も出さない(人数には含める)
  return {
    names: shown.map((r) => r.nickname),
    total: confirmed.reduce((n, r) => n + r.partySize, 0),
    photos: shown.map((r) => (typeof r.photoKey === "string" && /^[A-Za-z0-9_-]{22}$/.test(r.photoKey) ? r.photoKey : null)),
    origins: shown.map((r) => originOf(r.source)),
  };
}

// ログイン中のメンバーにだけ見せる「参加者一覧」(2026-12 追加指示)。参加確定の申込の、代表者と同行者を1人ずつ並べる。
// 上の公開の一覧とは別。未ログインの画面には渡さない。主催者が隠した申込は、同行者も含めて名前を出さない(人数には含める)。
export type RosterRow = PartRow & { members?: unknown };
// companionOf は、同行者を登録した代表者(その申込の申込者)のニックネーム。代表者本人には付けない。
export type Roster = { entries: { name: string; photoKey: string | null; origin: Origin; companionOf?: string }[]; total: number };

export function toMemberRoster(rows: RosterRow[]): Roster {
  const confirmed = rows.filter((r) => r.status === "confirmed").sort((a, b) => a.createdAt - b.createdAt);
  const entries = confirmed.filter((r) => r.publicHidden !== true).flatMap((r) => {
    const rep = toPublicParticipants([r]); // 代表者の名前・写真は、公開の一覧と同じ決まり
    const companions = Array.isArray(r.members) ? r.members.filter((m): m is string => typeof m === "string" && m.trim() !== "") : [];
    return [
      { name: rep.names[0], photoKey: rep.photos[0], origin: rep.origins[0] },
      ...companions.slice(0, Math.max(0, r.partySize - 1)).map((name) => ({ name, photoKey: null, origin: rep.origins[0], companionOf: rep.names[0] })), // 同行者はアカウントがないため、写真はない
    ];
  });
  return { entries, total: confirmed.reduce((n, r) => n + r.partySize, 0) };
}

