import test from "node:test";
import assert from "node:assert/strict";
import { toPublicParticipants } from "../src/lib/domain/participants.ts";

const r = (nickname, partySize, status, extra = {}) => ({ nickname, partySize, status, createdAt: 1, ...extra });

test("公開の参加者一覧: 参加確定の代表者だけ。待ち・繰上げ中・取消・期限切れは出さない", () => {
  const p = toPublicParticipants([r("甲", 1, "confirmed"), r("乙", 1, "waitlisted"), r("丙", 1, "offered"), r("丁", 1, "cancelled"), r("戊", 1, "expired")]);
  assert.deepEqual(p, { names: ["甲"], total: 1, photos: [null] });
});
test("同行者は名前を出さず人数にだけ含める。隠した人は名前を出さないが人数には含める", () => {
  const p = toPublicParticipants([r("甲", 3, "confirmed"), r("乙", 1, "confirmed", { publicHidden: true })]);
  assert.deepEqual(p, { names: ["甲"], total: 4, photos: [null] });
});
test("申込順に並ぶ/誰もいなければ空", () => {
  assert.deepEqual(toPublicParticipants([r("後", 1, "confirmed", { createdAt: 9 }), r("先", 1, "confirmed", { createdAt: 2 })]).names, ["先", "後"]);
  assert.deepEqual(toPublicParticipants([]), { names: [], total: 0, photos: [] });
});
test("返すのは names と total と photos だけ(トークン・ブラウザ識別・金額などのフィールドを持たない)", () => {
  const p = toPublicParticipants([{ ...r("甲", 1, "confirmed"), token: "secret", browserHash: "h", paidYen: 500 }]);
  assert.deepEqual(Object.keys(p).sort(), ["names", "photos", "total"]);
  assert.ok(!JSON.stringify(p).includes("secret") && !JSON.stringify(p).includes("500"));
});

const KEY = "AbCdEfGhIjKlMnOpQrStUv"; // 22文字
test("写真: 本人が公開を選んだ人のキーだけを、名前と同じ順で返す。隠した人は写真も出さない。形式の違うキーは出さない", () => {
  const p = toPublicParticipants([
    r("先", 1, "confirmed", { createdAt: 1, photoKey: KEY }),
    r("隠", 1, "confirmed", { createdAt: 2, photoKey: KEY, publicHidden: true }),
    r("無", 1, "confirmed", { createdAt: 3 }),
    r("変", 1, "confirmed", { createdAt: 4, photoKey: "short" }),
    r("型", 1, "confirmed", { createdAt: 5, photoKey: 123 }),
  ]);
  assert.deepEqual(p.names, ["先", "無", "変", "型"]);
  assert.deepEqual(p.photos, [KEY, null, null, null]);
  assert.equal(p.total, 5);
});

import { toMemberRoster } from "../src/lib/domain/participants.ts";
test("参加者一覧(ログイン中向け): 参加確定の代表者と同行者を全員、申込順に1人ずつ。人数は公開の一覧と同じ", () => {
  const rows = [
    r("後", 1, "confirmed", { createdAt: 9 }),
    r("先", 3, "confirmed", { createdAt: 1, photoKey: KEY, members: ["連れ1", "連れ2"] }),
    r("待", 2, "waitlisted", { members: ["待連れ"] }),
    r("消", 1, "cancelled"),
  ];
  const x = toMemberRoster(rows);
  assert.deepEqual(x.entries.map((e) => e.name), ["先", "連れ1", "連れ2", "後"]);
  assert.deepEqual(x.entries.map((e) => e.photoKey), [KEY, null, null, null]);
  assert.equal(x.total, toPublicParticipants(rows).total);
  assert.equal(x.entries.length, x.total);
  assert.deepEqual(x.entries.map((e) => e.companionOf), [undefined, "先", "先", undefined], "同行者にだけ、登録した代表者が付く");
});
test("参加者一覧: 隠した申込は同行者も名前を出さない(人数には含む)。同行者の名前がない分は人数だけ", () => {
  const x = toMemberRoster([
    r("隠", 2, "confirmed", { publicHidden: true, members: ["隠連れ"] }),
    r("名無", 3, "confirmed", { createdAt: 2 }),
    r("多", 1, "confirmed", { createdAt: 3, members: ["余分"] }),
  ]);
  assert.deepEqual(x.entries.map((e) => e.name), ["名無", "多"]);
  assert.equal(x.total, 6);
  assert.ok(!JSON.stringify(x).includes("隠"), "隠した申込は、登録者としても出ない");
});
test("公開の一覧は、同行者の名前が渡されても出さない", () => {
  const p = JSON.stringify(toPublicParticipants([r("甲", 2, "confirmed", { members: ["秘密の連れ"] })]));
  assert.ok(!p.includes("秘密の連れ") && !p.includes("companionOf"));
});

