"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { rankMemberHits, type MemberSearchHit } from "@/lib/domain/member-search";

type Props = {
  initialQuery?: string;
  demoMembers?: MemberSearchHit[];
  onSelect?: (member: MemberSearchHit) => void;
};

const isHit = (value: unknown): value is MemberSearchHit =>
  typeof value === "object" && value !== null &&
  typeof (value as MemberSearchHit).id === "string" &&
  typeof (value as MemberSearchHit).nickname === "string";

// 主催者が遠隔でスタンプを付与するときの会員検索。
// 入力すると候補を出し、候補を選ぶとその会員のスタンプ操作へ進む。
// 候補が読み込めなくても、従来どおり検索ボタンで探せる。
export default function MemberSearchAutocomplete({ initialQuery = "", demoMembers, onSelect }: Props) {
  const router = useRouter();
  const listId = useId();
  const [value, setValue] = useState(initialQuery);
  const [enabled, setEnabled] = useState(false);
  const [active, setActive] = useState(-1);
  const [remote, setRemote] = useState<{ query: string; members: MemberSearchHit[] }>({ query: "", members: [] });
  const [errorQuery, setErrorQuery] = useState("");
  const composing = useRef(false);
  const query = value.trim();

  const demoCandidates = useMemo(
    () => (demoMembers && enabled && query ? rankMemberHits(demoMembers, query, 10) : []),
    [demoMembers, enabled, query],
  );
  const candidates = demoMembers ? demoCandidates : remote.query === query ? remote.members : [];
  const status = !demoMembers && enabled && query && errorQuery === query
    ? "error"
    : !demoMembers && enabled && query && remote.query !== query
      ? "loading"
      : "idle";
  const open = enabled && Boolean(query) && (Boolean(demoMembers) || status !== "idle" || remote.query === query);

  useEffect(() => {
    if (demoMembers || !enabled || !query || remote.query === query) return;

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/admin/stamp/members/search?q=${encodeURIComponent(query)}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("search failed");
        const data = (await response.json()) as { members?: unknown };
        const members = Array.isArray(data.members) ? data.members.filter(isHit).slice(0, 10) : [];
        setErrorQuery("");
        setRemote({ query, members });
      } catch (error) {
        if ((error as Error).name !== "AbortError") setErrorQuery(query);
      }
    }, 180);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [demoMembers, enabled, query, remote.query]);

  const select = (member: MemberSearchHit) => {
    setEnabled(false);
    setValue(member.nickname);
    setActive(-1);
    if (onSelect) onSelect(member);
    else router.push(`/admin/stamp/members?m=${encodeURIComponent(member.id)}`);
  };

  return (
    <form
      className="relative flex gap-2"
      action={demoMembers ? undefined : "/admin/stamp/members"}
      onSubmit={(event) => {
        if (demoMembers) event.preventDefault();
        setEnabled(false);
        setActive(-1);
      }}
    >
      <div className="relative min-w-0 flex-1">
        <input
          name="q"
          value={value}
          placeholder="ニックネームで検索"
          className="w-full rounded border p-3"
          autoComplete="off"
          autoCapitalize="none"
          enterKeyHint="search"
          role="combobox"
          aria-label="ニックネームで検索"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
          onFocus={() => {
            setEnabled(true);
            setActive(-1);
          }}
          onChange={(event) => {
            setEnabled(true);
            setActive(-1);
            setValue(event.target.value);
          }}
          onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={(event) => {
            composing.current = false;
            setEnabled(true);
            setActive(-1);
            setValue(event.currentTarget.value);
          }}
          onBlur={(event) => {
            if (!event.currentTarget.parentElement?.contains(event.relatedTarget as Node | null)) {
              setEnabled(false);
              setActive(-1);
            }
          }}
          onKeyDown={(event) => {
            if (composing.current) return;
            if (event.key === "ArrowDown" && candidates.length > 0) {
              event.preventDefault();
              setEnabled(true);
              setActive((current) => (current + 1) % candidates.length);
            } else if (event.key === "ArrowUp" && candidates.length > 0) {
              event.preventDefault();
              setEnabled(true);
              setActive((current) => (current <= 0 ? candidates.length - 1 : current - 1));
            } else if (event.key === "Enter" && open && active >= 0 && candidates[active]) {
              event.preventDefault();
              select(candidates[active]);
            } else if (event.key === "Escape") {
              setEnabled(false);
              setActive(-1);
            }
          }}
        />
        {open && (
          <div className="absolute inset-x-0 top-full z-20 mt-1 overflow-hidden rounded border bg-white shadow-lg">
            {status === "loading" ? (
              <p className="p-3 text-sm text-gray-500" role="status">候補を探しています…</p>
            ) : status === "error" ? (
              <p className="p-3 text-sm text-red-700" role="status">候補を読み込めませんでした。検索ボタンでも探せます。</p>
            ) : candidates.length === 0 ? (
              <p className="p-3 text-sm text-gray-500" role="status">候補がありません</p>
            ) : (
              <ul id={listId} role="listbox" aria-label="会員候補" className="max-h-80 overflow-y-auto py-1">
                {candidates.map((member, index) => (
                  <li key={member.id} id={`${listId}-${index}`} role="option" aria-selected={index === active}>
                    <button
                      type="button"
                      className={`flex min-h-11 w-full items-center px-3 py-2 text-left text-base ${index === active ? "bg-blue-50" : "bg-white"}`}
                      onMouseEnter={() => setActive(index)}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => select(member)}
                    >
                      {member.nickname}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
      <button className="shrink-0 rounded border px-4">検索</button>
    </form>
  );
}
