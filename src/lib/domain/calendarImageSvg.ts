// 月間カレンダー画像のSVG生成(純粋関数)。ブラウザ(canvasでPNG化)とテスト/サンプル生成(sharp)で同じ文字列を使う。
// 外部画像・Webフォントは使わない。日本語は端末の標準フォント(iOS: ヒラギノ角ゴ)で描く。
import { COMPACT_GAP, COMPACT_ROW_H, buildCalendarModel, ellipsize, layoutDay, textWidth, wrapVenue, type CalendarModel, type DayEvent, type ImgEvent } from "./calendarImage.ts";

import { HEADER, FOOTER } from "./calendarImageArtwork.ts";

export const IMG_W = 1920, IMG_H = 1280;
const FONT = `'Hiragino Sans','Hiragino Kaku Gothic ProN','Noto Sans JP','Yu Gothic','Meiryo',sans-serif`;
const LATIN = `Arial,'Helvetica Neue','Hiragino Sans',sans-serif`;
const DATES = `Verdana,Arial,sans-serif`;
const NAVY = "#0d1b36", BLUE = "#1675c5", SUN = "#ca1820", SAT = "#126ebc", LINE = "#ccd2df";
const EN = ["JANUARY", "FEBRUARY", "MARCH", "APRIL", "MAY", "JUNE", "JULY", "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER"];
const WD = ["日", "月", "火", "水", "木", "金", "土"];

const esc = (s: string) => s.replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "\ufffd").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const n = (v: number) => Math.round(v * 100) / 100;

// ---- 小さな図形 ----
function shuttle(x: number, y: number, size: number): string {
  return `<g transform="translate(${n(x - size / 2)} ${n(y - size / 2)}) scale(${n(size / 28)})" fill="#eef7ff" stroke="${NAVY}" stroke-width="1.35" stroke-linejoin="round">
<path d="M4 19 L10 3 Q13 -1 16 3 Q20 0 22 5 Q26 4 26 9 Q30 12 26 15 L10 24 Z"/>
<path d="M7 20 L16 3 M8 21 L22 5 M9 22 L26 9 M6 16 L13 21" fill="none"/>
<circle cx="5.5" cy="22.5" r="4"/>
</g>`;
}
function volley(x: number, y: number, size: number, id: string): string {
  const s = size / 100;
  return `<g transform="translate(${n(x)} ${n(y)}) scale(${n(s)})"><clipPath id="${id}"><circle r="46"/></clipPath>
<circle r="46" fill="#f6c637"/>
<g clip-path="url(#${id})"><path d="M-50 4 Q-6 -26 50 -4 L50 50 L-50 50 Z" fill="#1f62c4"/><path d="M-50 4 Q-6 -26 50 -4" fill="none" stroke="#fff" stroke-width="7"/>
<path d="M-18 -50 Q8 0 -22 50" fill="none" stroke="#fff" stroke-width="6"/><path d="M26 -50 Q4 -12 26 8" fill="none" stroke="#fff" stroke-width="6"/></g>
<circle r="46" fill="none" stroke="${NAVY}" stroke-width="5"/></g>`;
}
const pinIcon = (x: number, y: number, k: number, c = BLUE) => `<g transform="translate(${n(x)} ${n(y)}) scale(${n(k)})"><path d="M0 -11 C-7 -11 -10 -5 -10 -1 C-10 7 0 16 0 16 C0 16 10 7 10 -1 C10 -5 7 -11 0 -11Z" fill="${c}"/><circle cy="-1" r="3.6" fill="#fff"/></g>`;
const clockIcon = (x: number, y: number, k: number, c = BLUE) => `<g transform="translate(${n(x)} ${n(y)}) scale(${n(k)})"><circle r="10" fill="none" stroke="${c}" stroke-width="3"/><path d="M0 -5 V0 L4 3" fill="none" stroke="${c}" stroke-width="2.6" stroke-linecap="round"/></g>`;
function sportIcon(sport: string, cx: number, cy: number, size: number, uid: string): string {
  if (sport === "volleyball") return volley(cx, cy, size, `vb${uid}`);
  if (sport === "badminton") return shuttle(cx, cy, size);
  return `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(size / 2.4)}" fill="${BLUE}"/>`;
}

const shortSport = (e: DayEvent) => (e.sport === "badminton" ? "バド" : e.sport === "volleyball" ? "バレー" : "他");
// ---- カード ----
const CARD_FILL = "url(#card)";
function card(w: number, h: number, radius: number) {
  return `<rect width="${n(w)}" height="${n(h)}" rx="${radius}" fill="${CARD_FILL}"/>`;
}

const venueSize = (line: string, index: number, w: number) => index === 0 ? 14 : Math.min(12.5, (w - 49) / textWidth(line, 1));

function fullCard(e: DayEvent, x: number, y: number, w: number, h: number, lines: string[], uid: string): string {
  const fullH = 63 + lines.length * 13;
  const k = Math.min(1, h / fullH);
  const width = Math.max(
    51 + textWidth(e.sportLabel, 19),
    47 + textWidth(e.time, 17),
    ...lines.map((line, i) => 49 + textWidth(line, venueSize(line, i, w))),
  );
  const timeY = 55 + lines.length * 13;
  return `<g transform="translate(${n(x)} ${n(y)}) scale(${Math.floor(k * 1000) / 1000})">
${card(Math.min(w, width), fullH, 13)}
${sportIcon(e.sport, 21, 19, 27, uid)}
<text x="43" y="26" font-size="19" font-weight="800">${esc(e.sportLabel)}</text>
${lines.length ? pinIcon(18, 46, 0.73) : ""}
${lines.map((line, i) => `<text x="40" y="${50 + i * 13}" font-size="${n(venueSize(line, i, w))}" font-weight="700">${esc(line)}</text>`).join("")}
${clockIcon(19, timeY - 6, 0.78)}
<text x="40" y="${timeY}" font-family="${LATIN}" font-size="17" font-weight="700">${esc(e.time)}</text>
</g>`;
}

function splitCard(e: DayEvent, x: number, y: number, maxW: number, h: number, uid: string): string {
  const two = h >= 39 && e.venue.trim() !== "";
  const r1 = two ? 13 : h / 2;
  const short = shortSport(e);
  const headingWidth = 43 + textWidth(short, 13) + textWidth(e.time, 11);
  const venueWidth = two ? 32 + textWidth(e.venue, 11) : 0;
  const w = Math.min(maxW, Math.max(headingWidth, venueWidth));
  const venue = two ? ellipsize(e.venue, w - 32, 11) : "";
  return `<g transform="translate(${n(x)} ${n(y)})">
${card(w, h, 8)}
${sportIcon(e.sport, 15, r1, 17, uid)}
<text x="27" y="${n(r1 + 4)}" font-size="13" font-weight="700">${esc(short)}</text>
<text x="${n(w - 8)}" y="${n(r1 + 4)}" text-anchor="end" font-family="${LATIN}" font-size="11" font-weight="700">${esc(e.time)}</text>
${two ? pinIcon(14, 28, 0.45) + `<text x="24" y="33" font-size="11" font-weight="650">${esc(venue)}</text>` : ""}
</g>`;
}

function compactRow(e: DayEvent, x: number, y: number, uid: string): string {
  return `<g transform="translate(${n(x)} ${n(y)})">
${card(112, COMPACT_ROW_H, 6)}
${sportIcon(e.sport, 12, COMPACT_ROW_H / 2, 14, uid)}
<text x="24" y="14" font-size="11" font-weight="700">${esc(shortSport(e))}</text>
<text x="104" y="14" text-anchor="end" font-family="${LATIN}" font-size="11" font-weight="700">${esc(e.startTime)}〜</text>
</g>`;
}

// ---- 全体 ----
export function renderCalendarSvg(year: number, month: number, events: ImgEvent[]): string {
  return renderModelSvg(buildCalendarModel(year, month, events));
}

export function renderModelSvg(model: CalendarModel): string {
  const { year, month, weeks } = model;
  // The five-week layout follows the reference's grid boundaries.
  const columns = [19, 197, 385, 567, 752, 935, 1122, 1303];
  const top = 123, firstDay = 161, bottom = 800;
  const rows = weeks.length === 5 ? [161, 305, 441, 568, 692, 800]
    : Array.from({ length: weeks.length + 1 }, (_, i) => firstDay + (bottom - firstDay) * i / weeks.length);
  let uid = 0;
  const body: string[] = [];

  body.push('<rect width="1320" height="862" fill="url(#bg)"/>');
  body.push(header(year, month));
  body.push('<rect x="19" y="123" width="1284" height="677" rx="17" fill="url(#paper)"/>');
  body.push('<g clip-path="url(#gridclip)">');
  WD.forEach((day, i) => {
    const x = columns[i], width = columns[i + 1] - x;
    const bg = i === 0 ? "#f8dadd" : i === 6 ? "#cee6fc" : "#eceef2";
    const fg = i === 0 ? SUN : i === 6 ? SAT : NAVY;
    body.push(`<rect x="${x}" y="${top}" width="${width}" height="${firstDay - top}" fill="${bg}"/>`);
    body.push(`<text x="${x + width / 2}" y="150" text-anchor="middle" font-size="22" font-weight="800" fill="${fg}">${day}</text>`);
  });
  for (const y of rows.slice(0, -1)) body.push(`<path d="M19 ${n(y)} H1303" stroke="${LINE}" stroke-width=".8"/>`);
  for (const x of columns.slice(1, -1)) body.push(`<path d="M${x} ${top} V${bottom}" stroke="${LINE}"/>`);

  weeks.forEach((week, r) => week.forEach((cell) => {
    const x = columns[cell.col], y = rows[r];
    const color = cell.col === 0 ? SUN : cell.col === 6 ? SAT : NAVY;
    body.push(`<text x="${x + 15}" y="${n(y + 32)}" font-family="${DATES}" font-size="25" font-weight="700" fill="${color}" opacity="${cell.inMonth ? 1 : .32}">${cell.day}</text>`);
    if (!cell.events.length) return;

    const ax = x + 7, ay = y + 37, w = columns[cell.col + 1] - x - 12, h = rows[r + 1] - ay - 2;
    const event = cell.events[0];
    let lines = wrapVenue(event.venue, w - 49, 14, 3);
    // Keep type larger in short rows when the secondary venue detail can fit on one line.
    if (lines.length === 3 && h < 96 && !lines[2].endsWith("…")) {
      const detail = lines.slice(1).join(" ");
      if (venueSize(detail, 1, w) >= 10.5) lines = [lines[0], detail];
    }
    const layout = layoutDay(cell.events.length, h, 63 + lines.length * 13);
    if (layout.mode === "full") {
      body.push(fullCard(event, ax, ay, w, h, lines, String(uid++)));
    } else if (layout.mode === "split") {
      const height = Math.min(44, (h - (layout.shown - 1) * COMPACT_GAP) / layout.shown);
      for (let i = 0; i < layout.shown; i++) {
        body.push(splitCard(cell.events[i], ax, ay + i * (height + COMPACT_GAP), w, height, String(uid++)));
      }
    } else if (layout.mode === "compact") {
      for (let i = 0; i < layout.shown; i++) {
        body.push(compactRow(cell.events[i], ax, ay + i * (COMPACT_ROW_H + COMPACT_GAP), String(uid++)));
      }
      if (layout.more) {
        const labelY = ay + layout.shown * (COMPACT_ROW_H + COMPACT_GAP);
        body.push(`<text x="${ax + 8}" y="${n(labelY + 14)}" font-size="11" font-weight="700" fill="${BLUE}">他${layout.more}件</text>`);
      }
    }
  }));
  body.push('</g><rect x="19" y="123" width="1284" height="677" rx="17" fill="none" stroke="#cbd6e2"/>');
  body.push(artwork(FOOTER, 0, 809, 1320, 53));
  body.push(`<text x="179" y="845" font-family="${LATIN}" font-size="8" font-weight="700" letter-spacing="4" fill="#e7effb">BADMINTON / VOLLEYBALL</text>`);

  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${IMG_W}" height="${IMG_H}" viewBox="0 0 1320 862" preserveAspectRatio="none" font-family="${FONT}" fill="${NAVY}">
<defs>
<linearGradient id="bg" x2=".05" y2="1"><stop stop-color="#d6e8f8"/><stop offset=".15" stop-color="#f1f9fc"/><stop offset="1" stop-color="#e7f5fc"/></linearGradient>
<linearGradient id="paper" x2=".9" y2="1"><stop stop-color="#f8f9fc"/><stop offset=".6" stop-color="#fbfbfd"/><stop offset="1" stop-color="#f6f8fc"/></linearGradient>
<linearGradient id="card" x2="1" y2="1"><stop stop-color="#e4effc"/><stop offset="1" stop-color="#d7e9fa"/></linearGradient>
<linearGradient id="navy" x2=".1" y2="1"><stop stop-color="#063a6d"/><stop offset=".55" stop-color="#05264e"/><stop offset="1" stop-color="#021d3b"/></linearGradient>
<clipPath id="gridclip"><rect x="19" y="123" width="1284" height="677" rx="17"/></clipPath>
</defs>
${body.join("\n")}
</svg>`;
}

function artwork(data: string, x: number, y: number, width: number, height: number): string {
  return `<image x="${x}" y="${y}" width="${width}" height="${height}" xlink:href="${data}"/>`;
}

function header(year: number, month: number): string {
  return `<g>
${artwork(HEADER, 417, 0, 903, 123)}
<rect x="18" y="-18" width="399" height="126" rx="17" fill="url(#navy)"/>
<text x="57" y="36" font-family="${LATIN}" font-size="35" font-weight="700" fill="#f7fbff">${year}<tspan font-family="${FONT}" font-size="29">年</tspan></text>
<text x="58" y="93" font-family="${LATIN}" font-size="15" font-weight="700" fill="#f7fbff" letter-spacing="3.6">${EN[month - 1]} ${year}</text>
<text x="382" y="76" text-anchor="end" font-family="${LATIN}" font-size="94" font-weight="700" fill="#f7fbff">${month}<tspan dy="-3" font-family="${FONT}" font-size="63">月</tspan></text>
</g>`;
}
