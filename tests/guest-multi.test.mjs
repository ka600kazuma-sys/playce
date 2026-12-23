// まとめて申込(/g/multi)。申込の保存・定員・締切の判定は既存のゲスト申込(guest.test.mjs)で検証済みのため、ここでは
// 送信本文・結果の整理・対象イベント・既存APIの再利用・ルートの衝突なしを確認する。Firestore には接続しない。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { MULTI_LIST_MAX, pickMultiEvents, multiTitle, buildReserveBody, summarize, failText, FAIL_MSG } from "../src/lib/domain/guestMulti.ts";
import { guestCompanionsSchema, MAX_GUEST_COMPANIONS, isIdemKeyShape } from "../src/lib/domain/guest.ts";

test("対象は、これから開催の公開中だけ(過去・中止・延期・下書き・非表示は出さない)。近い順で一覧の上限あり", () => {
  const now = Date.parse("2026-12-23T12:00:00+09:00");
  const ev = (id, day, status = "published") => ({ id, status, startAt: `${day}T19:00:00+09:00` });
  const list = [ev("later", "2027-02-01"), ev("past", "2026-12-22"), ev("c", "2027-01-05", "cancelled"), ev("p", "2027-01-05", "postponed"), ev("d", "2027-01-05", "draft"), ev("h", "2027-01-05", "hidden"), ev("soon", "2026-12-23")];
  assert.deepEqual(pickMultiEvents(list, now).map((e) => e.id), ["soon", "later"]);
  const many = Array.from({ length: MULTI_LIST_MAX + 1 }, (_, i) => ev(`e${i}`, `2027-0${3 + Math.floor(i / 28)}-${String((i % 28) + 1).padStart(2, "0")}`));
  assert.equal(pickMultiEvents(many, now).length, MULTI_LIST_MAX);
});
test("送信本文: 同行者はイベントごと、空の行は送らず、既存APIの検証を通る", () => {
  const a = buildReserveBody({ eventId: "E1", nickname: "たろう", key: "k".repeat(22), companions: ["はなこ", "  ", " じろう "], heardFrom: "", website: "" });
  const b = buildReserveBody({ eventId: "E2", nickname: "たろう", key: "j".repeat(22), companions: [], heardFrom: "", website: "" });
  assert.deepEqual(a.members, ["はなこ", "じろう"]);
  assert.deepEqual(b.members, []);
  assert.equal(a.nickname, b.nickname);
  assert.notEqual(a.key, b.key);
  assert.equal(guestCompanionsSchema.safeParse(a.members).success, true);
  assert.equal(isIdemKeyShape(a.key), true);
  assert.equal(guestCompanionsSchema.safeParse(Array(MAX_GUEST_COMPANIONS + 1).fill("a")).success, false); // 上限は既存と同じ(9人)
});
test("結果: 全部成功=all / 一部=partial / 全部失敗=none / 未送信=idle", () => {
  const ids = ["a", "b", "c"];
  const ok = { ok: true, reservationNo: "W-AAAA", path: "/g/a/m/x", replay: false };
  const ng = { ok: false, code: "full" };
  assert.equal(summarize(ids, { a: ok, b: ok, c: ok }).kind, "all");
  const p = summarize(ids, { a: ok, b: ng, c: ok });
  assert.equal(p.kind, "partial"); assert.deepEqual(p.okIds, ["a", "c"]); assert.deepEqual(p.failIds, ["b"]);
  assert.equal(summarize(ids, { a: ng, b: ng, c: ng }).kind, "none");
  assert.equal(summarize(ids, {}).kind, "idle");
  assert.equal(summarize([], {}).kind, "idle");
  assert.equal(summarize(ids, { a: ok, b: ok }).kind, "idle"); // c が未送信なら完了扱いにしない
});
test("失敗の文言: 満員・締切・重複(キー衝突)・通信不明を区別し、必ず「予約できていない/確認できていない」と読める", () => {
  for (const c of ["full", "closed", "idem_conflict", "already_cancelled", "busy", "unknown"]) assert.match(failText({ code: c }), /予約できていません|確認できていません/);
  assert.match(FAIL_MSG.full, /満員/); assert.match(FAIL_MSG.closed, /終了/);
  assert.match(failText({ code: "invalid", message: "ニックネームを入力してください" }), /ニックネームを入力/);
});
test("既存の予約APIをそのまま使う(新しい保存処理を作らない)・ルートが /g/[id] と衝突しない", () => {
  const ui = readFileSync(new URL("../src/app/g/multi/MultiReserve.tsx", import.meta.url), "utf8");
  assert.match(ui, /\/api\/guest\/reserve/);
  assert.match(ui, /X-Requested-With": "guest"/);
  assert.equal(existsSync(new URL("../src/app/api/guest/multi", import.meta.url)), false);
  assert.equal(existsSync(new URL("../src/app/g/multi/page.tsx", import.meta.url)), true);
  assert.equal(existsSync(new URL("../src/app/g/[id]/page.tsx", import.meta.url)), true); // 動的ルートは別のまま。静的な multi が優先される
  assert.match(readFileSync(new URL("../src/app/g/multi/page.tsx", import.meta.url), "utf8"), /noindex|index: false/);
});
test("競技の絵文字・アイコンを付けない", () => {
  const src = ["MultiReserve.tsx", "page.tsx"].map((f) => readFileSync(new URL(`../src/app/g/multi/${f}`, import.meta.url), "utf8")).join("\n");
  assert.equal(/[\u{1F3F8}\u{1F3D0}\u{1F3C0}\u{26BD}\u{1F3F8}\u{1F3D3}\u{1F3BE}]|<Icon|<svg/u.test(src.replace(/<SuccessCheck/g, "")), false);
});
test("1/10 の表示名だけ「バドミントン・バレーボール」に上書きし、他は登録のタイトルのまま", () => {
  assert.equal(multiTitle("CFHiijljga5C5BAiAcDg", "バレーボール"), "バドミントン・バレーボール");
  assert.equal(multiTitle("M8MwTtJ51qQzyz9Thxpr", "バドミントン"), "バドミントン");
  assert.equal(multiTitle("fPT1nId16yaY6HUQKGDQ", "バレーボール"), "バレーボール");
});
