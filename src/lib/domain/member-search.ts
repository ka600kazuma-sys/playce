export type MemberSearchHit = { id: string; nickname: string };

const normalize = (value: string) => value.normalize("NFKC").trim().toLowerCase();

// 主催者が遠隔でスタンプを付与するときの会員検索。
// 完全一致を先に、次に先頭一致、最後に部分一致を出す。会員IDの完全一致も候補にする。
export function rankMemberHits(members: MemberSearchHit[], query: string, limit = 10): MemberSearchHit[] {
  const q = normalize(query);
  const raw = query.trim();
  if (!q || q.length > 30) return [];

  const max = Math.max(1, Math.min(30, Math.floor(limit) || 10));
  return members
    .map((member) => {
      const nickname = normalize(member.nickname);
      const rank = member.id === raw || nickname === q ? 0 : nickname.startsWith(q) ? 1 : nickname.includes(q) ? 2 : -1;
      return { member, rank };
    })
    .filter((hit) => hit.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.member.nickname.localeCompare(b.member.nickname, "ja") || a.member.id.localeCompare(b.member.id))
    .slice(0, max)
    .map((hit) => hit.member);
}
