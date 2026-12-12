// カレンダー画像のサンプル生成(開発用)。本番と同じ renderCalendarSvg を使い、sharp(Next.js 同梱)でPNG化する。
// 使い方: node scripts/calendar-sample.mjs [出力先.png]   ※サンプルのイベントはダミー(ポスター見本と同じ内容)
import sharp from "sharp";
import { renderCalendarSvg } from "../src/lib/domain/calendarImageSvg.ts";

const V1 = "大和工業アリーナ サブアリーナ（2分の1)", V2 = "総合スポーツ会館 競技場";
const Y = Number(process.env.SAMPLE_Y ?? 2026), M = String(process.env.SAMPLE_M ?? 12).padStart(2, "0");
const ev = (d, sport, venue) => ({ sport, venue, status: "published", startAt: `${Y}-${M}-${d}T19:00:00+09:00`, endAt: `${Y}-${M}-${d}T21:00:00+09:00` });
const events = [ev("02", "badminton", V1), ev("08", "volleyball", V1), ev("17", "volleyball", V2), ev("22", "badminton", V1)];
if (process.env.SAMPLE_BUSY) events.push(ev("02", "volleyball", V2), ev("22", "volleyball", V2), ev("22", "badminton", V2), ev("22", "badminton", V1), ev("22", "volleyball", V1), { ...ev("09", "badminton", V1), status: "cancelled" });
const out = process.argv[2] ?? `sample_${Y}-${M}_v2.png`;
const svg = renderCalendarSvg(Y, Number(M), events);
await sharp(Buffer.from(svg)).png().toFile(out);
console.log("wrote", out);
