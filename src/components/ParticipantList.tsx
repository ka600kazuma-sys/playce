import { ORIGIN_LABEL, type Origin, type PublicParticipants, type Roster } from "@/lib/domain/participants";

// 参加者1人分のチップ(写真か頭文字の円+ニックネーム)。
function Chip({ name, photoKey, origin, companionOf }: { name: string; photoKey: string | null | undefined; origin: Origin; companionOf?: string }) {
  return (
    <li className="flex items-center gap-1.5 rounded-full bg-tint py-1 pl-1 pr-3 text-sm text-navy">
      {photoKey ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`/photo/${photoKey}`} alt="" width={28} height={28} loading="lazy" decoding="async" className="h-7 w-7 flex-none rounded-full border border-white bg-white object-cover" />
      ) : (
        <span aria-hidden className="grid h-7 w-7 flex-none place-items-center rounded-full bg-white font-serif text-xs text-navy">{Array.from(name)[0] ?? ""}</span>
      )}
      <span className="flex flex-col leading-tight">
        <span>{name}</span>
        {companionOf && <span className="text-[11px] text-soft">{companionOf}さんの同行者</span>}
        <span className="text-[11px] text-soft" data-testid="origin">{ORIGIN_LABEL[origin]}</span>
      </span>
    </li>
  );
}

// ログイン中のメンバー向けの参加者一覧(代表者と同行者を全員)。未ログインでは、データ自体を渡さないため表示されない。
// 主催者が隠した申込の人は名前を出さず、「ほか○人」にまとめる。
export function MemberRoster({ r }: { r: Roster }) {
  if (r.total === 0) return null;
  const rest = r.total - r.entries.length;
  return (
    <section className="grid gap-1.5 border-t border-line pt-3" aria-label="参加者一覧">
      <h4 className="m-0 text-[15px] font-semibold">参加者一覧</h4>
      <ul className="flex flex-wrap gap-1.5">
        {r.entries.map((x, i) => <Chip key={`${i}-${x.name}`} name={x.name} photoKey={x.photoKey} origin={x.origin} companionOf={x.companionOf} />)}
        {rest > 0 && <li className="rounded-full border border-line px-3 py-1 text-sm text-soft">ほか {rest}人</li>}
      </ul>
    </section>
  );
}

// 参加表明の一覧(公開)。代表者のニックネームと、本人が表示を選んだ人の写真だけを表示し、同行者・非表示の人は人数にだけ含める。
// 写真がない人は、ニックネームの頭文字を円の中に出す。写真は /photo/[公開用キー](メンバーとは無関係のキー)から取得する。
export function ParticipantList({ p }: { p: PublicParticipants | undefined }) {
  const total = p?.total ?? 0;
  const names = p?.names ?? [];
  const photos = p?.photos ?? [];
  const rest = total - names.length;
  return (
    <div className="grid gap-1.5" aria-label="参加表明">
      <p className="text-[15px] font-semibold">参加表明 {total}人</p>
      {total === 0 ? <p className="text-sm text-soft">まだ参加表明はありません。</p> : (
        <ul className="flex flex-wrap gap-1.5">
          {names.map((n, i) => <Chip key={`${i}-${n}`} name={n} photoKey={photos[i]} origin={p?.origins?.[i] ?? "app"} />)}
          {rest > 0 && <li className="rounded-full border border-line px-3 py-1 text-sm text-soft">ほか {rest}人</li>}
        </ul>
      )}
    </div>
  );
}
