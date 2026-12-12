// 月間カレンダー画像のSVG生成(純粋関数)。ブラウザ(canvasでPNG化)とテスト/サンプル生成(sharp)で同じ文字列を使う。
// 外部画像・Webフォントは使わない。日本語は端末の標準フォント(iOS: ヒラギノ角ゴ)で描く。
import { COMPACT_GAP, COMPACT_ROW_H, buildCalendarModel, ellipsize, layoutDay, wrapVenue, type CalendarModel, type DayEvent, type ImgEvent } from "./calendarImage.ts";

export const IMG_W = 1920, IMG_H = 1280;
const FONT = `'Hiragino Sans','Hiragino Kaku Gothic ProN','Noto Sans JP','Yu Gothic','Meiryo',sans-serif`;
const LATIN = `'Avenir Next','Helvetica Neue',Arial,'Hiragino Sans',sans-serif`;
const NAVY = "#0f2750", BLUE = "#1b73e8", SUN = "#e1202f", SAT = "#1b73e8", LINE = "#d3dcee";
const EN = ["JANUARY", "FEBRUARY", "MARCH", "APRIL", "MAY", "JUNE", "JULY", "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER"];
const WD = ["日", "月", "火", "水", "木", "金", "土"];

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const n = (v: number) => Math.round(v * 100) / 100;

// ---- 小さな図形 ----
function shuttle(x: number, y: number, size: number, rot = 35, ink = NAVY): string {
  const s = size / 100;
  return `<g transform="translate(${n(x)} ${n(y)}) rotate(${rot}) scale(${n(s)}) translate(-50 -50)">
<path d="M38 74 L14 14 Q50 2 86 14 L62 74 Z" fill="#fff" stroke="${ink}" stroke-width="3.5" stroke-linejoin="round"/>
<path d="M26 40 Q50 48 74 40 M32 58 Q50 64 68 58" fill="none" stroke="#9db8dd" stroke-width="2.5"/>
<path d="M30 74 L24 12 M42 74 L37 9 M54 74 L50 8 M66 74 L63 9 M72 74 L76 12" stroke="#9db8dd" stroke-width="2.2" fill="none"/>
<path d="M14 14 Q50 2 86 14" fill="none" stroke="${BLUE}" stroke-width="5" stroke-linecap="round"/>
<ellipse cx="50" cy="82" rx="14" ry="11" fill="#f1ede4" stroke="${ink}" stroke-width="3.5"/>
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
  if (sport === "badminton") return shuttle(cx, cy, size, 35);
  return `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(size / 2.4)}" fill="${BLUE}"/>`;
}

const shortSport = (e: DayEvent) => (e.sport === "badminton" ? "バド" : e.sport === "volleyball" ? "バレー" : "他");
// ---- カード ----
const CARD_FILL = "#d5e7fb", CARD_STROKE = "#bcd6f3";
function card(x: number, y: number, w: number, h: number) { return `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="14" fill="${CARD_FILL}" stroke="${CARD_STROKE}" stroke-width="1.5"/>`; }

// 詳細カードの高さ(倍率k=1のとき)。会場の行数で変わる。
const fullHeight = (venueLines: number) => 10 + 32 + 8 + venueLines * 21 + 8 + 26 + 10;

function fullCard(e: DayEvent, x: number, y: number, w: number, availH: number, uid: string): string {
  const venueLines = wrapVenue(e.venue, w - 12 - 36 - 8, 17, 2).length || 1;
  const k = Math.min(1, availH / fullHeight(venueLines));
  const px = (v: number) => v * k;
  const lines = wrapVenue(e.venue, (w - 12 - 36 - 8) / k, 17, 2);
  const h = fullHeight(lines.length) * k;
  let cy = y + px(10);
  let out = card(x, y, w, h);
  out += sportIcon(e.sport, x + px(12) + px(15), cy + px(16), px(30), uid);
  out += `<text x="${n(x + px(12 + 30 + 8))}" y="${n(cy + px(25))}" font-family="${FONT}" font-size="${n(px(25))}" font-weight="800" fill="${NAVY}">${esc(e.sportLabel)}</text>`;
  cy += px(32 + 8);
  out += pinIcon(x + px(12 + 9), cy + px(11), px(0.85));
  lines.forEach((l, i) => { out += `<text x="${n(x + px(12 + 28))}" y="${n(cy + px(16) + i * px(21))}" font-family="${FONT}" font-size="${n(px(i === 0 && lines.length > 1 ? 17 : 17))}" font-weight="600" fill="${NAVY}">${esc(l)}</text>`; });
  cy += px(lines.length * 21 + 8);
  out += clockIcon(x + px(12 + 9), cy + px(13), px(0.95));
  out += `<text x="${n(x + px(12 + 28))}" y="${n(cy + px(21))}" font-family="${LATIN}" font-size="${n(px(21))}" font-weight="700" fill="${NAVY}">${esc(e.time)}</text>`;
  return out;
}

// 2件: 縮小カード(1行目=競技と時間、2行目=会場1行)
function splitCard(e: DayEvent, x: number, y: number, w: number, h: number, uid: string): string {
  const two = h >= 58;
  let out = card(x, y, w, h);
  const r1 = two ? y + h * 0.34 : y + h / 2;
  out += sportIcon(e.sport, x + 22, r1, 24, uid);
  out += `<text x="${n(x + 40)}" y="${n(r1 + 6)}" font-family="${FONT}" font-size="18" font-weight="800" fill="${NAVY}">${esc(shortSport(e))}</text>`;
  out += `<text x="${n(x + w - 10)}" y="${n(r1 + 5)}" text-anchor="end" font-family="${LATIN}" font-size="15" font-weight="700" fill="${NAVY}">${esc(e.time.replace(/ /g, ""))}</text>`;
  if (two) {
    out += pinIcon(x + 20, y + h * 0.72, 0.62);
    out += `<text x="${n(x + 34)}" y="${n(y + h * 0.72 + 5)}" font-family="${FONT}" font-size="14.5" font-weight="600" fill="${NAVY}">${esc(ellipsize(e.venue, w - 34 - 8, 14.5))}</text>`;
  }
  return out;
}

// 3件以上: 1行の簡易表示
function compactRow(e: DayEvent, x: number, y: number, w: number, uid: string): string {
  const short = shortSport(e);
  return card(x, y, w, COMPACT_ROW_H) + sportIcon(e.sport, x + 18, y + COMPACT_ROW_H / 2, 20, uid)
    + `<text x="${n(x + 34)}" y="${n(y + 19.5)}" font-family="${FONT}" font-size="16" font-weight="800" fill="${NAVY}">${esc(short)}</text>`
    + `<text x="${n(x + w - 10)}" y="${n(y + 19.5)}" text-anchor="end" font-family="${LATIN}" font-size="15" font-weight="700" fill="${NAVY}">${esc(e.startTime)}〜</text>`;
}

// ---- 全体 ----
export function renderCalendarSvg(year: number, month: number, events: ImgEvent[]): string {
  return renderModelSvg(buildCalendarModel(year, month, events));
}

export function renderModelSvg(model: CalendarModel): string {
  const { year, month, weeks } = model;
  const M = 28, GX = M, GW = IMG_W - 2 * M, WDY = 188, WDH = 50, GY = WDY + WDH, GB = 1176;
  const rows = weeks.length, cw = GW / 7, rh = (GB - GY) / rows;
  const dateH = rows > 5 ? 40 : 48;
  let uid = 0;
  const body: string[] = [];

  // 背景
  body.push(`<rect width="${IMG_W}" height="${IMG_H}" fill="url(#bg)"/>`);
  body.push(header(year, month));

  // 枠(角丸)と曜日行
  body.push(`<rect x="${GX}" y="${WDY}" width="${GW}" height="${GB - WDY}" rx="20" fill="#fff" stroke="#c9d6ea" stroke-width="2"/>`);
  body.push(`<g clip-path="url(#gridclip)">`);
  WD.forEach((w, i) => {
    const bg = i === 0 ? "#fbd9dc" : i === 6 ? "#cfe3fb" : "#eceef2", fg = i === 0 ? SUN : i === 6 ? SAT : "#1c2f55";
    body.push(`<rect x="${n(GX + i * cw)}" y="${WDY}" width="${n(cw)}" height="${WDH}" fill="${bg}"/>`);
    body.push(`<text x="${n(GX + i * cw + cw / 2)}" y="${WDY + 35}" text-anchor="middle" font-family="${FONT}" font-size="27" font-weight="800" fill="${fg}">${w}</text>`);
  });
  // 罫線
  for (let r = 1; r < rows; r++) body.push(`<path d="M${GX} ${n(GY + r * rh)} H${GX + GW}" stroke="${LINE}" stroke-width="2"/>`);
  for (let c = 1; c < 7; c++) body.push(`<path d="M${n(GX + c * cw)} ${WDY} V${GB}" stroke="${LINE}" stroke-width="2"/>`);

  weeks.forEach((week, r) => week.forEach((cell) => {
    const x0 = GX + cell.col * cw, y0 = GY + r * rh;
    const adj = !cell.inMonth;
    const col = cell.col === 0 ? (adj ? "#f1a3aa" : SUN) : cell.col === 6 ? (adj ? "#a6c9f3" : SAT) : adj ? "#b9c0cd" : NAVY;
    body.push(`<text x="${n(x0 + 16)}" y="${n(y0 + dateH - 10)}" font-family="${LATIN}" font-size="${rows > 5 ? 32 : 36}" font-weight="700" fill="${col}">${cell.day}</text>`);
    if (!cell.events.length) return;
    const ax = x0 + 8, aw = cw - 16, ay = y0 + dateH, ah = rh - dateH - 7;
    const full = fullHeight(wrapVenue(cell.events[0].venue, aw - 12 - 36 - 8, 17, 2).length || 1);
    const lay = layoutDay(cell.events.length, ah, full);
    if (lay.mode === "full") body.push(fullCard(cell.events[0], ax, ay, aw, ah, `${uid++}`));
    else if (lay.mode === "split") {
      const h = (ah - COMPACT_GAP) / lay.shown;
      for (let i = 0; i < lay.shown; i++) body.push(splitCard(cell.events[i], ax, ay + i * (h + COMPACT_GAP), aw, h, `${uid++}`));
    } else {
      for (let i = 0; i < lay.shown; i++) body.push(compactRow(cell.events[i], ax, ay + i * (COMPACT_ROW_H + COMPACT_GAP), aw, `${uid++}`));
      if (lay.more > 0) {
        const y = ay + lay.shown * (COMPACT_ROW_H + COMPACT_GAP);
        body.push(`<rect x="${n(ax)}" y="${n(y)}" width="${n(aw)}" height="${COMPACT_ROW_H}" rx="14" fill="#fff" stroke="${CARD_STROKE}" stroke-width="1.5"/><text x="${n(ax + aw / 2)}" y="${n(y + 19.5)}" text-anchor="middle" font-family="${FONT}" font-size="16" font-weight="800" fill="${BLUE}">他${lay.more}件</text>`);
      }
    }
  }));
  body.push(`</g>`);
  body.push(footer());

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${IMG_W}" height="${IMG_H}" viewBox="0 0 ${IMG_W} ${IMG_H}">
<defs>
<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f4f8fd"/><stop offset="1" stop-color="#e3eefa"/></linearGradient>
<linearGradient id="hd" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#f3f8fe"/><stop offset=".55" stop-color="#e4eefa"/><stop offset="1" stop-color="#bcd3ea"/></linearGradient>
<linearGradient id="navy" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0d2f66"/><stop offset="1" stop-color="#071c3e"/></linearGradient>
<linearGradient id="ft" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#06193a"/><stop offset=".5" stop-color="#0a2c62"/><stop offset="1" stop-color="#1459b0"/></linearGradient>
<filter id="blur" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="14"/></filter>
<clipPath id="gridclip"><rect x="${GX}" y="${WDY}" width="${GW}" height="${GB - WDY}" rx="20"/></clipPath>
</defs>
${body.join("\n")}
</svg>`;
}

function header(year: number, month: number): string {
  return `<g>
<rect width="${IMG_W}" height="184" fill="url(#hd)"/>
<g filter="url(#blur)" opacity=".75"><ellipse cx="1500" cy="40" rx="190" ry="60" fill="#ffffff"/><ellipse cx="1750" cy="120" rx="150" ry="36" fill="#9cc0e6"/><rect x="1380" y="10" width="520" height="40" fill="#7fa8d6" opacity=".6"/><ellipse cx="1100" cy="150" rx="260" ry="30" fill="#ffffff"/></g>
<path d="M1260 150 Q1500 120 1920 150 M1260 175 Q1560 140 1920 172" fill="none" stroke="#fff" stroke-width="3" opacity=".7"/>
${shuttle(1490, 96, 120, 28)}
<g transform="translate(1800 20) rotate(-18)"><ellipse rx="200" ry="150" fill="none" stroke="#1b2a44" stroke-width="12"/><ellipse rx="188" ry="138" fill="rgba(255,255,255,.12)" stroke="#6b7c99" stroke-width="2"/>
<path d="M-170 -60 H170 M-190 0 H190 M-170 60 H170 M-120 -110 V110 M-60 -130 V130 M0 -138 V138 M60 -130 V130 M120 -110 V110" stroke="#aebbd1" stroke-width="1.6" opacity=".7"/></g>
<text x="1745" y="106" transform="rotate(-18 1745 106)" font-family="'Snell Roundhand','Brush Script MT','Hiragino Sans',cursive" font-style="italic" font-size="46" font-weight="700" fill="#fff" stroke="#1b2a44" stroke-width="1" paint-order="stroke">Let's</text>
<text x="1775" y="150" transform="rotate(-18 1775 150)" font-family="'Snell Roundhand','Brush Script MT','Hiragino Sans',cursive" font-style="italic" font-size="46" font-weight="700" fill="#fff" stroke="#1b2a44" stroke-width="1" paint-order="stroke">Play!</text>
<path d="M28 -40 H590 a24 24 0 0 1 24 24 V120 a24 24 0 0 1 -24 24 H52 a24 24 0 0 1 -24 -24 Z" fill="url(#navy)"/>
<text x="62" y="48" font-family="${LATIN}" font-size="38" font-weight="800" fill="#fff">${year}年</text>
<text x="300" y="120" font-family="${FONT}" font-size="104" font-weight="800" fill="#fff" textLength="${month >= 10 ? 236 : 150}" lengthAdjust="spacingAndGlyphs">${month}月</text>
<text x="62" y="126" font-family="${LATIN}" font-size="21" font-weight="700" fill="#fff" letter-spacing="3.6">${EN[month - 1]} ${year}</text>
${shuttle(692, 88, 108, 30)}
<text x="786" y="104" font-family="${LATIN}" font-size="92" font-weight="800" fill="${NAVY}" textLength="400" lengthAdjust="spacingAndGlyphs">PLAYCE</text>
<path d="M790 118 Q980 132 1190 108" fill="none" stroke="${BLUE}" stroke-width="5" stroke-linecap="round" opacity=".8"/>
<text x="790" y="148" font-family="${LATIN}" font-size="20" font-weight="700" fill="#1c2f55" letter-spacing="3" textLength="396" lengthAdjust="spacing">BADMINTON / VOLLEYBALL</text>
${volley(1252, 76, 100, "vbh")}
</g>`;
}

function footer(): string {
  const y = 1196, h = IMG_H - y;
  return `<g>
<rect y="${y}" width="${IMG_W}" height="${h}" fill="url(#ft)"/>
<g stroke="#fff" opacity=".28" stroke-width="3" fill="none"><path d="M1100 ${IMG_H} L1560 ${y + 20} L1920 ${y + 5}"/><path d="M1300 ${IMG_H} L1700 ${y + 40}"/><path d="M900 ${IMG_H} L1300 ${y + 30}"/></g>
${shuttle(66, y + 42, 56, 30, "#fff").replace(/fill="#f1ede4"/, 'fill="#fff"')}
<text x="116" y="${y + 40}" font-family="${LATIN}" font-size="31" font-weight="900" fill="#fff" letter-spacing="1">PLAYCE</text>
<text x="118" y="${y + 60}" font-family="${LATIN}" font-size="10.5" font-weight="700" fill="#cfe0f7" letter-spacing="1.6">BADMINTON / VOLLEYBALL</text>
<text x="330" y="${y + 52}" font-family="${LATIN}" font-size="15" font-weight="600" fill="#e8f0fb" letter-spacing="6">BADMINTON / VOLLEYBALL</text>
<text x="790" y="${y + 52}" font-family="${LATIN}" font-size="15" font-weight="600" fill="#e8f0fb" letter-spacing="6">GOOD PEOPLE</text>
<text x="1010" y="${y + 52}" font-family="${LATIN}" font-size="15" font-weight="600" fill="#e8f0fb" letter-spacing="6">GOOD TIME</text>
</g>`;
}
