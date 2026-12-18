// 主催者が遠隔でスタンプを付与するときの、会員検索オートコンプリート。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { rankMemberHits } from "../src/lib/domain/member-search.ts";

const members = [
  { id: "m1", nickname: "たなか" },
  { id: "m2", nickname: "たろう" },
  { id: "m3", nickname: "あたなか" },
  { id: "m4", nickname: "タナカユウ" },
  { id: "m5", nickname: "Sakura" },
  { id: "m6", nickname: "さくら" },
];

test("候補は完全一致・先頭一致・部分一致の順で、件数を絞れる", () => {
  assert.deepEqual(rankMemberHits(members, "たなか").map((m) => m.id), ["m1", "m3"]);
  assert.deepEqual(rankMemberHits(members, "た").map((m) => m.id), ["m1", "m2", "m3"]);
  assert.deepEqual(rankMemberHits(members, "た", 2).map((m) => m.id), ["m1", "m2"]);
});

test("全角・大文字小文字をそろえ、会員IDの完全一致も候補にする", () => {
  assert.deepEqual(rankMemberHits(members, "ＳＡＫＵ").map((m) => m.id), ["m5"]);
  assert.deepEqual(rankMemberHits(members, "m4").map((m) => m.id), ["m4"]);
  assert.deepEqual(rankMemberHits(members, "  "), []);
  assert.deepEqual(rankMemberHits(members, "x".repeat(31)), []);
});

test("候補APIは主催者だけに返し、キャッシュさせない", () => {
  const route = readFileSync(new URL("../src/app/api/admin/stamp/members/search/route.ts", import.meta.url), "utf8");
  assert.match(route, /getAdmin\(\)/);
  assert.match(route, /admin\.role !== "owner"/);
  assert.match(route, /status: 401/);
  assert.match(route, /status: 403/);
  assert.match(route, /private, no-store/);
  assert.match(route, /searchMembers\(q, 10\)/);
});

test("実際の付与画面と確認用プレビューが同じ検索欄を使う", () => {
  const page = readFileSync(new URL("../src/app/admin/(protected)/stamp/members/page.tsx", import.meta.url), "utf8");
  const preview = readFileSync(new URL("../src/app/preview/stamp-search/StampSearchPreview.tsx", import.meta.url), "utf8");
  assert.match(page, /<MemberSearchAutocomplete initialQuery=\{q\} \/>/);
  assert.match(preview, /<MemberSearchAutocomplete demoMembers=\{DEMO_MEMBERS\}/);
  assert.doesNotMatch(preview, /@\/lib\/repo|@\/lib\/firebase|adminAdjustPoints/);
});
