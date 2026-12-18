"use client";

import { useMemo, useState } from "react";
import MemberSearchAutocomplete from "@/app/admin/(protected)/stamp/members/MemberSearchAutocomplete";
import type { MemberSearchHit } from "@/lib/domain/member-search";

const DEMO_MEMBERS: (MemberSearchHit & { sport: string; points: number })[] = [
  { id: "demo-aoi", nickname: "あおい", sport: "バドミントン", points: 2 },
  { id: "demo-akari", nickname: "あかり", sport: "バレーボール", points: 4 },
  { id: "demo-taro", nickname: "たろう", sport: "バドミントン", points: 1 },
  { id: "demo-tanaka", nickname: "たなか", sport: "バレーボール", points: 3 },
  { id: "demo-tanaka-yu", nickname: "タナカユウ", sport: "バドミントン", points: 0 },
  { id: "demo-sakura", nickname: "さくら", sport: "バレーボール", points: 2 },
  { id: "demo-sakura-en", nickname: "Sakura", sport: "バドミントン", points: 5 },
  { id: "demo-ren", nickname: "れん", sport: "バレーボール", points: 1 },
  { id: "demo-rui", nickname: "るい", sport: "バドミントン", points: 3 },
  { id: "demo-dream", nickname: "どりーむ", sport: "バレーボール", points: 0 },
  { id: "demo-toto", nickname: "とと", sport: "バドミントン", points: 4 },
  { id: "demo-yasushi", nickname: "やすし", sport: "バレーボール", points: 2 },
  { id: "demo-hinata", nickname: "ひなた", sport: "バドミントン", points: 1 },
  { id: "demo-shikaku", nickname: "しかく", sport: "バレーボール", points: 3 },
  { id: "demo-ayame", nickname: "あやめ", sport: "バドミントン", points: 0 },
];

export default function StampSearchPreview() {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [extraPoints, setExtraPoints] = useState<Record<string, number>>({});
  const selected = useMemo(() => DEMO_MEMBERS.find((member) => member.id === selectedId) ?? null, [selectedId]);
  const points = selected ? selected.points + (extraPoints[selected.id] ?? 0) : 0;

  return (
    <main className="mx-auto max-w-3xl space-y-4 p-4">
      <div className="space-y-1">
        <p className="text-sm font-semibold text-blue-700">確認用プレビュー</p>
        <h1 className="text-xl font-bold">主催者のスタンプ付与検索</h1>
        <p className="text-sm text-gray-600">
          ニックネームを入力すると候補が出ます。例えば「た」「さ」「S」「あ」と入れて、候補をタップしてみてください。
          ここは架空の会員だけを使い、実際のスタンプは付きません。
        </p>
      </div>

      <MemberSearchAutocomplete demoMembers={DEMO_MEMBERS} onSelect={(member) => setSelectedId(member.id)} />

      {selected ? (
        <section className="space-y-3 rounded border p-4" aria-live="polite">
          <div>
            <h2 className="text-lg font-semibold">{selected.nickname}</h2>
            <p className="text-sm text-gray-600">{selected.sport} ・ 現在 {points} / 5 ポイント（確認用）</p>
          </div>
          <button
            type="button"
            className="w-full rounded bg-black p-3 font-semibold text-white"
            onClick={() => setExtraPoints((current) => ({ ...current, [selected.id]: (current[selected.id] ?? 0) + 1 }))}
          >
            スタンプを1個付与する（確認用）
          </button>
          {(extraPoints[selected.id] ?? 0) > 0 && (
            <p className="rounded border border-green-300 bg-green-50 p-3 text-sm">
              {selected.nickname}さんに確認用スタンプを{extraPoints[selected.id]}個付けました。実データには反映されていません。
            </p>
          )}
        </section>
      ) : (
        <p className="rounded border border-dashed p-4 text-sm text-gray-500">候補を選ぶと、ここにその会員の付与画面が出ます。</p>
      )}
    </main>
  );
}
