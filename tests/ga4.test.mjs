// GA4 の整形・許可リスト(純粋関数)。トークン・個人を識別できるURL・クエリが、送信対象に残らないことを確認する。外部通信なし。
import test from "node:test";
import assert from "node:assert/strict";
import { safeLocation, safePath, isTrackedPath, isViewPath, safeReferrer, safeParams, eventIdOf, safeSport, safeTitle, successLocation, GA_ID_RE } from "../src/lib/analytics/ga.ts";

const B = "https://playce--playce-e1455.asia-east1.hosted.app";
const TOKEN = "Zk3_example-token-0123456789abcdefghij";

test("計測してよいページ(許可リスト)", () => {
  for (const p of ["/", "/events/abcDEF123", "/events/abcDEF123/apply", "/g/abcDEF123", "/g/multi", "/login", "/signup", "/privacy", "/guide", "/next", "/next/badminton"]) assert.ok(isViewPath(p), p);
  assert.ok(isTrackedPath("/events/abc/mine"), "申込成功イベントだけは、申込確認画面でも送れる");
  assert.ok(!isViewPath("/events/abc/mine"), "ただし page_view は送らない");
});
test("会員専用・管理・トークン入りURLは、許可リスト外(何も送らない)", () => {
  for (const p of [
    "/admin", "/admin/events", "/me", "/account", "/account/avatar", "/contact", `/contact/t/${TOKEN}`, "/stamp", "/stamp/points", `/stamp/t/badminton/${TOKEN}`, `/stamp/q/abc/1/${TOKEN}`,
    "/checkin", "/settings", "/matches/abc", `/events/abc/r/${TOKEN}`, `/g/abc/m/${TOKEN}`, `/r/abc/${TOKEN}`, "/r/resume", "/photo/abc", "/api/guest/reserve", "/restore", "/events/abc/apply/extra",
  ]) { assert.ok(!isTrackedPath(p), p); assert.equal(safePath(p), null, p); assert.equal(safeLocation(`${B}${p}?x=1`, B), null, p); }
});
test("page_location は パス + 登録済みの utm 値だけ(クエリ・ハッシュ・個人情報を捨てる)", () => {
  const l = safeLocation(`${B}/events/abc?utm_source=instagram&utm_medium=social&utm_campaign=playce-2027-01&utm_term=a&utm_content=b&utm_id=c&email=a@b.c&nickname=太郎&token=${TOKEN}&_gl=1*abc#frag`, B);
  assert.equal(l, `${B}/events/abc?utm_source=instagram&utm_medium=social&utm_campaign=playce-2027-01`);
  assert.equal(safeLocation(`${B}/events/abc/apply?err=${encodeURIComponent("この名前は使われています")}`, B), `${B}/events/abc/apply`);
  assert.equal(safeLocation(`${B}/login?next=${encodeURIComponent("/events/abc/apply")}`, B), `${B}/login`);
  assert.equal(safeLocation(`${B}/?utm_medium=bio&utm_campaign=c1&utm_source=${"x".repeat(300)}&utm_term=instagram`, B), `${B}/`, "未登録値は捨てる");
  assert.equal(safeLocation(`${B}/?utm_source=TARO%40EXAMPLE.COM&utm_source=instagram`, B), `${B}/`, "重複キーは先頭の値だけを見る");
  assert.equal(safeLocation("::::", "not a url"), null);
});
test("page_title は、パスごとの固定文言(document.title を使わない)", () => {
  assert.equal(safeTitle("/"), "PLAYCE イベントカレンダー");
  assert.equal(safeTitle("/login"), "ログイン | PLAYCE");
  assert.equal(safeTitle("/signup"), "ニックネーム登録 | PLAYCE");
  assert.equal(safeTitle("/privacy"), "プライバシー・アクセス解析 | PLAYCE");
  assert.equal(safeTitle("/guide"), "はじめての方へ | PLAYCE");
  for (const p of ["/next", "/next/badminton"]) assert.equal(safeTitle(p), "次回の開催 | PLAYCE", p);
  for (const p of ["/events/abc", "/events/abc/apply", "/g/abc", "/g/multi"]) assert.equal(safeTitle(p), "開催の詳細・参加申込 | PLAYCE", p);
  for (const p of ["/events/abc/mine", "/account", `/contact/t/${TOKEN}`]) assert.equal(safeTitle(p), "PLAYCE", p);
});
test("申込確認画面の成功イベントは、公開ページ /events/ID の場所にする", () => {
  assert.equal(successLocation(`${B}/events/abc/mine?new=1&done=x&utm_source=line&token=${TOKEN}#h`, B), `${B}/events/abc?utm_source=line`);
  for (const p of ["/events/abc", "/events/abc/r/x", "/me", "/g/abc"]) assert.equal(successLocation(`${B}${p}`, B), null, p);
  assert.equal(successLocation("::::", "not a url"), null);
});
test("page_referrer は、外部サイトならオリジンだけ。同一サイトなら、前の整形済みページ", () => {
  assert.equal(safeReferrer("https://l.instagram.com/?u=https%3A%2F%2Fx&e=AT0secrettoken", `${B}/`, null), "https://l.instagram.com/");
  assert.equal(safeReferrer(`${B}/contact/t/${TOKEN}`, `${B}/`, null), undefined);
  assert.equal(safeReferrer("javascript:alert(1)", `${B}/`, null), undefined);
  assert.equal(safeReferrer("", `${B}/`, null), undefined);
  assert.equal(safeReferrer("https://x.test/a?b=c", `${B}/`, `${B}/events/abc`), `${B}/events/abc`);
});
test("イベントのパラメータは許可した項目・安全な文字だけ。個人情報の項目・長い値は捨てる", () => {
  assert.deepEqual(safeParams({ event_id: "abc123", sport: "badminton", method: "guest", link_location: "hp_card", registration_status: "confirmed", nickname: "太郎", email: "a@b.c", token: TOKEN, url: `${B}/x?token=1` }),
    { sport: "badminton", method: "guest", link_location: "hp_card", registration_status: "confirmed", playce_event_id: "abc123" });
  assert.deepEqual(safeParams({ event_id: "太郎", sport: "a b", method: "x".repeat(65) }), {});
  assert.equal(safeSport("badminton"), "badminton"); assert.equal(safeSport("<script>"), undefined);
});
test("開催IDの取り出し(/g/multi は開催ではない)", () => {
  assert.equal(eventIdOf("/events/abc123"), "abc123"); assert.equal(eventIdOf("/g/abc123"), "abc123"); assert.equal(eventIdOf("/events/abc123/apply"), "abc123");
  assert.equal(eventIdOf("/g/multi"), undefined); assert.equal(eventIdOf("/contact"), undefined);
});
test("測定IDの形式", () => { assert.ok(GA_ID_RE.test("G-DTS38KDMDK")); assert.ok(!GA_ID_RE.test("UA-1234-1")); assert.ok(!GA_ID_RE.test("")); });
