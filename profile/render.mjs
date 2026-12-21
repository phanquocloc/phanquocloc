import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import * as simpleIcons from "simple-icons";
import subsetFont from "subset-font";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const CONFIG_PATH = path.join(__dirname, "config.json");
const DATA_PATH = path.join(__dirname, "data", "github.json");
const CARDS_DIR = path.join(__dirname, "cards");
const FONTS_DIR = path.join(__dirname, "fonts");
const README_PATH = path.join(ROOT, "README.md");

const FONT_REGULAR_PATH = path.join(FONTS_DIR, "JetBrainsMono-Regular.ttf");
const FONT_BOLD_PATH = path.join(FONTS_DIR, "JetBrainsMono-Bold.ttf");

let regularFontBuffer;
let boldFontBuffer;
const fontSubsetCache = new Map();

// ─── Utilities ───────────────────────────────────────────────────────────────

function esc(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function hexToRgb(hex) {
  const clean = hex.replace("#", "");
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex(r, g, b) {
  const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    "#" +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase()
  );
}

function lerpColor(hexA, hexB, t) {
  const [r1, g1, b1] = hexToRgb(hexA);
  const [r2, g2, b2] = hexToRgb(hexB);
  return rgbToHex(r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t);
}

/**
 * Interpolate `count` shades along a palette of anchor hex colors.
 */
function samplePalette(anchors, count) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const pos = (i / (count - 1)) * (anchors.length - 1);
    const idx = Math.floor(pos);
    const frac = pos - idx;
    if (idx >= anchors.length - 1) {
      out.push(anchors[anchors.length - 1]);
    } else {
      out.push(lerpColor(anchors[idx], anchors[idx + 1], frac));
    }
  }
  return out;
}

function seededRand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function shortHash(text) {
  return crypto.createHash("sha1").update(text).digest("hex").slice(0, 7);
}

function wrapText(text, maxChars) {
  const words = text.split(/\s+/);
  const lines = [];
  let line = "";
  for (const word of words) {
    if (!line) {
      line = word;
    } else if (line.length + 1 + word.length <= maxChars) {
      line += " " + word;
    } else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function formatNumber(n) {
  return Number(n || 0).toLocaleString("en-US");
}

function formatShortDate(iso) {
  if (!iso) return "";
  const [y, m, d] = iso.split("-").map(Number);
  const months = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];
  return `${months[(m || 1) - 1]} ${d}, ${y}`;
}

function formatMonthDay(iso) {
  if (!iso) return "";
  const [, m, d] = iso.split("-").map(Number);
  const months = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];
  return `${months[(m || 1) - 1]} ${d}`;
}

// ─── Font Subsetting ─────────────────────────────────────────────────────────

async function getSubsetFontCss(usedText) {
  const uniqueChars = [...new Set(Array.from(usedText))].sort().join("");
  const key = uniqueChars;
  if (fontSubsetCache.has(key)) {
    return fontSubsetCache.get(key);
  }

  const [regWoff2, boldWoff2] = await Promise.all([
    subsetFont(regularFontBuffer, uniqueChars, { targetFormat: "woff2" }),
    subsetFont(boldFontBuffer, uniqueChars, { targetFormat: "woff2" }),
  ]);

  const css = `
@font-face {
  font-family: 'JetBrains Mono';
  font-style: normal;
  font-weight: 400;
  src: url('data:font/woff2;base64,${regWoff2.toString("base64")}') format('woff2');
}
@font-face {
  font-family: 'JetBrains Mono';
  font-style: normal;
  font-weight: 700;
  src: url('data:font/woff2;base64,${boldWoff2.toString("base64")}') format('woff2');
}`;

  fontSubsetCache.set(key, css);
  return css;
}

function extractTextFromSvgBody(svgBody) {
  // Strip tags and unescape basic XML entities so subset-font gets every rendered glyph.
  const withoutTags = svgBody.replace(/<[^>]+>/g, " ");
  const decoded = withoutTags
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
  return decoded;
}

async function wrapSvg({ width, height, title, css, body, theme }) {
  const textUsed = extractTextFromSvgBody(body) + " ";
  const fontCss = await getSubsetFontCss(textUsed);
  const fullCss = `
${fontCss}
text {
  font-family: 'JetBrains Mono', monospace;
}
.t-main { fill: ${theme.text}; }
.t-sec  { fill: ${theme.secondary}; }
.t-acc  { fill: ${theme.squares[3]}; }
.t-hi   { fill: ${theme.squares[4]}; }
${css}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation: none !important;
    transition: none !important;
    opacity: 1 !important;
    transform: none !important;
    stroke-dashoffset: 0 !important;
  }
}
`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(title)}">
  <title>${esc(title)}</title>
  <style><![CDATA[${fullCss}]]></style>
  <rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="14" fill="${theme.card}" stroke="${theme.border}" stroke-width="1.5"/>
  ${body}
</svg>
`;
}

// ─── Icons (simple-icons + crisp line icon fallbacks) ────────────────────────

function renderIcon(iconKey, size, color, x, y) {
  if (iconKey && !iconKey.startsWith("custom:") && simpleIcons[iconKey]) {
    const icon = simpleIcons[iconKey];
    const scale = size / 24;
    return `<g transform="translate(${x}, ${y}) scale(${scale.toFixed(4)})"><path d="${icon.path}" fill="${color}"/></g>`;
  }

  const s = size / 24;
  if (iconKey === "custom:sql") {
    return `<g transform="translate(${x}, ${y}) scale(${s.toFixed(4)})" fill="none" stroke="${color}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
      <ellipse cx="12" cy="5.5" rx="7.5" ry="3"/>
      <path d="M4.5 5.5v13c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3v-13"/>
      <path d="M4.5 12c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3"/>
    </g>`;
  }
  if (iconKey === "custom:linkedin") {
    return `<g transform="translate(${x}, ${y}) scale(${s.toFixed(4)})" fill="none" stroke="${color}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
      <rect x="3" y="3" width="18" height="18" rx="3.5"/>
      <line x1="8" y1="11" x2="8" y2="16.5"/>
      <circle cx="8" cy="7.7" r="0.9" fill="${color}" stroke="none"/>
      <path d="M12 16.5v-5.5m0 2c0-1.6 1.2-2.2 2.3-2.2 1.4 0 2.2 0.9 2.2 2.6v3.1"/>
    </g>`;
  }
  if (iconKey === "custom:email") {
    return `<g transform="translate(${x}, ${y}) scale(${s.toFixed(4)})" fill="none" stroke="${color}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
      <rect x="2.5" y="4.5" width="19" height="15" rx="2.5"/>
      <path d="M3.5 6l8.5 6.8L20.5 6"/>
    </g>`;
  }

  // Generic square-grid fallback icon
  return `<g transform="translate(${x}, ${y}) scale(${s.toFixed(4)})" fill="none" stroke="${color}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
    <rect x="3" y="3" width="7" height="7" rx="1.5"/>
    <rect x="14" y="3" width="7" height="7" rx="1.5"/>
    <rect x="3" y="14" width="7" height="7" rx="1.5"/>
    <rect x="14" y="14" width="7" height="7" rx="1.5"/>
  </g>`;
}

// ─── 5x7 Pixel Font for Header Name ──────────────────────────────────────────

const PIXEL_FONT_5X7 = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  C: ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
  D: ["11100", "10010", "10001", "10001", "10001", "10010", "11100"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  G: ["01110", "10001", "10000", "10111", "10001", "10001", "01110"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
  J: ["00111", "00010", "00010", "00010", "10010", "10010", "01100"],
  K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  Q: ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  V: ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
  W: ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
  X: ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
  Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  Z: ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
  "0": ["01110", "10011", "10101", "10101", "11001", "10001", "01110"],
  "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
  "3": ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
  "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  "6": ["01110", "10000", "11110", "10001", "10001", "10001", "01110"],
  "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  "9": ["01110", "10001", "10001", "01111", "00001", "00001", "01110"],
  "-": ["00000", "00000", "00000", "11111", "00000", "00000", "00000"],
  " ": ["00", "00", "00", "00", "00", "00", "00"],
};

function buildPixelNameBitmap(text) {
  const chars = text.toUpperCase().split("");
  const rows = Array.from({ length: 7 }, () => []);
  chars.forEach((ch, idx) => {
    const glyph = PIXEL_FONT_5X7[ch] || PIXEL_FONT_5X7[" "];
    for (let r = 0; r < 7; r++) {
      for (const bit of glyph[r]) {
        rows[r].push(bit === "1" ? 1 : 0);
      }
      if (idx < chars.length - 1) {
        rows[r].push(0);
      }
    }
  });
  return rows;
}

// ─── Portrait Processor (40x40 grid, 7 accent shades + empty background) ────

async function buildPortraitGrid(avatarConfig) {
  const GRID = 40;
  const imgPath = path.resolve(ROOT, avatarConfig.path);
  const meta = await sharp(imgPath).metadata();
  const imgW = meta.width || 1000;
  const imgH = meta.height || 1000;

  const cropSize = Math.round(Math.min(imgW, imgH) * (avatarConfig.crop?.size ?? 0.7));
  const left = Math.max(
    0,
    Math.min(imgW - cropSize, Math.round(imgW * (avatarConfig.crop?.left ?? 0.15)))
  );
  const top = Math.max(
    0,
    Math.min(imgH - cropSize, Math.round(imgH * (avatarConfig.crop?.top ?? 0.15)))
  );

  // Extract RGB at 40x40 so we can cleanly separate any plain solid background (blue, white, gray, etc.)
  const { data: rgb } = await sharp(imgPath)
    .extract({ left, top, width: cropSize, height: cropSize })
    .sharpen({ sigma: 1.2 })
    .resize(GRID, GRID, { fit: "cover", kernel: "lanczos3" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const pixelRgb = (x, y) => {
    const o = (y * GRID + x) * 3;
    return [rgb[o], rgb[o + 1], rgb[o + 2]];
  };

  // Sample average background color from top corners
  const corners = [
    pixelRgb(0, 0),
    pixelRgb(1, 0),
    pixelRgb(GRID - 1, 0),
    pixelRgb(GRID - 2, 0),
  ];
  const bgRef = [0, 1, 2].map(
    (c) => corners.reduce((s, p) => s + p[c], 0) / corners.length
  );

  const colorDist = (x, y) => {
    const [r, g, b] = pixelRgb(x, y);
    const dr = r - bgRef[0];
    const dg = g - bgRef[1];
    const db = b - bgRef[2];
    return Math.sqrt(dr * dr + dg * dg + db * db);
  };

  // Flood-fill plain background from all outer border pixels matching corner color
  const isBg = new Uint8Array(GRID * GRID);
  const queue = [];
  const BG_TOLERANCE = 58;

  const trySeed = (x, y) => {
    const idx = y * GRID + x;
    if (!isBg[idx] && colorDist(x, y) <= BG_TOLERANCE) {
      isBg[idx] = 1;
      queue.push([x, y]);
    }
  };

  for (let x = 0; x < GRID; x++) {
    trySeed(x, 0);
    trySeed(x, GRID - 1);
  }
  for (let y = 0; y < GRID; y++) {
    trySeed(0, y);
    trySeed(GRID - 1, y);
  }

  let head = 0;
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  while (head < queue.length) {
    const [cx, cy] = queue[head++];
    for (const [dx, dy] of dirs) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || nx >= GRID || ny < 0 || ny >= GRID) continue;
      const idx = ny * GRID + nx;
      if (isBg[idx]) continue;
      if (colorDist(nx, ny) <= BG_TOLERANCE) {
        isBg[idx] = 1;
        queue.push([nx, ny]);
      }
    }
  }

  // Compute perceptual luminance for foreground pixels
  const lum = new Float32Array(GRID * GRID);
  const fgLums = [];
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      const idx = y * GRID + x;
      const [r, g, b] = pixelRgb(x, y);
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      lum[idx] = l;
      if (!isBg[idx]) fgLums.push(l);
    }
  }

  // Contrast stretch foreground (3rd–97th percentile) for rich 7-shade facial detail
  fgLums.sort((a, b) => a - b);
  const lowP = fgLums[Math.floor(fgLums.length * 0.03)] ?? 15;
  const highP = fgLums[Math.floor(fgLums.length * 0.97)] ?? 220;
  const span = Math.max(1, highP - lowP);

  const grid = [];
  for (let y = 0; y < GRID; y++) {
    const row = [];
    for (let x = 0; x < GRID; x++) {
      const idx = y * GRID + x;
      if (isBg[idx]) {
        row.push(-1);
      } else {
        const norm = Math.max(0, Math.min(1, (lum[idx] - lowP) / span));
        row.push(norm);
      }
    }
    grid.push(row);
  }
  return grid;
}

// ─── Sample Data Fallback (only used when profile/data/github.json is absent) ─

function buildSampleGitHubData(username) {
  const rand = seededRand(20261221);
  const weeks = [];
  const endDate = new Date("2026-12-20T00:00:00Z");
  const totalDays = 53 * 7;
  const startDate = new Date(endDate);
  startDate.setUTCDate(endDate.getUTCDate() - (totalDays - 1));

  let totalContributions = 0;
  let currentWeek = [];
  for (let i = 0; i < totalDays; i++) {
    const d = new Date(startDate);
    d.setUTCDate(startDate.getUTCDate() + i);
    const iso = d.toISOString().slice(0, 10);

    // Create a clean deterministic sample pattern with a 21-day longest streak & 6-day current streak
    let count = 0;
    const inLongest = i >= 210 && i <= 230;
    const inCurrent = i >= totalDays - 6;
    if (inLongest) {
      count = 2 + Math.floor(rand() * 8);
    } else if (inCurrent) {
      count = 1 + Math.floor(rand() * 6);
    } else {
      const r = rand();
      if (r > 0.42) {
        count = r > 0.88 ? 7 + Math.floor(rand() * 6) : r > 0.7 ? 3 + Math.floor(rand() * 4) : 1 + Math.floor(rand() * 2);
      }
    }

    const level =
      count === 0
        ? "NONE"
        : count <= 2
        ? "FIRST_QUARTILE"
        : count <= 5
        ? "SECOND_QUARTILE"
        : count <= 8
        ? "THIRD_QUARTILE"
        : "FOURTH_QUARTILE";

    totalContributions += count;
    currentWeek.push({ date: iso, count, level });
    if (currentWeek.length === 7) {
      weeks.push({ days: currentWeek });
      currentWeek = [];
    }
  }

  return {
    username,
    isSample: true,
    followers: 18,
    repos: 16,
    commits: 412,
    prs: 28,
    issues: 19,
    stars: 34,
    languages: [
      { name: "Dart", color: "#00B4AB", size: 340000 },
      { name: "TypeScript", color: "#3178C6", size: 250000 },
      { name: "Python", color: "#3572A5", size: 190000 },
      { name: "C++", color: "#F34B7D", size: 130000 },
      { name: "JavaScript", color: "#F1E05A", size: 90000 },
    ],
    calendar: {
      totalContributions,
      weeks,
    },
  };
}

async function loadGitHubData(username) {
  try {
    const raw = await fs.readFile(DATA_PATH, "utf8");
    const parsed = JSON.parse(raw);
    return { ...parsed, isSample: false };
  } catch {
    return buildSampleGitHubData(username);
  }
}

// ─── Streak Calculator ───────────────────────────────────────────────────────

function computeStreaks(calendar) {
  const allDays = [];
  for (let w = 0; w < calendar.weeks.length; w++) {
    const days = calendar.weeks[w].days;
    for (let d = 0; d < days.length; d++) {
      allDays.push({ ...days[d], week: w, dayOfWeek: d, index: allDays.length });
    }
  }

  let longestLen = 0;
  let longestStart = -1;
  let longestEnd = -1;

  let runLen = 0;
  let runStart = 0;
  for (let i = 0; i < allDays.length; i++) {
    if (allDays[i].count > 0) {
      if (runLen === 0) runStart = i;
      runLen++;
      if (runLen >= longestLen) {
        longestLen = runLen;
        longestStart = runStart;
        longestEnd = i;
      }
    } else {
      runLen = 0;
    }
  }

  // Current streak: count backwards from last day (or yesterday if today is 0)
  let endIdx = allDays.length - 1;
  if (endIdx >= 0 && allDays[endIdx].count === 0) {
    endIdx--;
  }
  let currentLen = 0;
  let currentStart = -1;
  let currentEnd = -1;
  if (endIdx >= 0 && allDays[endIdx].count > 0) {
    currentEnd = endIdx;
    let i = endIdx;
    while (i >= 0 && allDays[i].count > 0) {
      currentLen++;
      currentStart = i;
      i--;
    }
  }

  const longestDates = new Map();
  if (longestStart >= 0) {
    for (let i = longestStart; i <= longestEnd; i++) {
      longestDates.set(allDays[i].date, i - longestStart);
    }
  }

  return {
    allDays,
    firstDate: allDays[0]?.date || "",
    lastDate: allDays[allDays.length - 1]?.date || "",
    totalContributions: calendar.totalContributions,
    longest: {
      length: longestLen,
      startDate: longestStart >= 0 ? allDays[longestStart].date : "",
      endDate: longestEnd >= 0 ? allDays[longestEnd].date : "",
      dateToOrder: longestDates,
    },
    current: {
      length: currentLen,
      startDate: currentStart >= 0 ? allDays[currentStart].date : "",
      endDate: currentEnd >= 0 ? allDays[currentEnd].date : "",
    },
  };
}

// ─── Card 1: Header (1280 x 420) ─────────────────────────────────────────────

async function renderHeaderCard(config, portraitGrid, mode, theme) {
  const W = 1280;
  const H = 420;
  const sq = theme.squares;

  // 7 accent shades for the face, excluding empty square sq[0]
  // In light mode: darker image pixels -> darker accent (sq[4] = #9A0B10), lighter skin -> lighter tint near sq[1]
  // In dark mode: brighter skin -> brighter accent (sq[4] = #FF5A5E), darker hair/shadows -> deeper dark shade near sq[1]
  // This flips the shade mapping between light & dark mode so both preserve positive luminance polarity and read as a face!
  const faceShadesLight = samplePalette([sq[1], sq[2], sq[3], sq[4]], 7);
  const faceShadesDark = samplePalette([sq[1], sq[2], sq[3], sq[4]], 7);

  // Portrait 40x40 grid at x=50, y=50, pitch=8, rect=6.6
  const pX0 = 50;
  const pY0 = 50;
  const pPitch = 8;
  const pSize = 6.6;

  const portraitRects = [];
  for (let row = 0; row < 40; row++) {
    for (let col = 0; col < 40; col++) {
      const val = portraitGrid[row][col];
      const rx = pX0 + col * pPitch;
      const ry = pY0 + row * pPitch;
      const delay = ((row + col) * 0.017).toFixed(3);

      if (val < 0) {
        // Plain background -> empty square
        portraitRects.push(
          `<rect x="${rx}" y="${ry}" width="${pSize}" height="${pSize}" rx="1.4" fill="${sq[0]}" opacity="0.65"/>`
        );
      } else {
        // Map luminance to 0..6 shade index
        const shadeIdx =
          mode === "light"
            ? Math.min(6, Math.max(0, Math.round((1 - val) * 6)))
            : Math.min(6, Math.max(0, Math.round(val * 6)));
        const fill =
          mode === "light" ? faceShadesLight[shadeIdx] : faceShadesDark[shadeIdx];
        portraitRects.push(
          `<rect class="p-sq" x="${rx}" y="${ry}" width="${pSize}" height="${pSize}" rx="1.4" fill="${fill}" style="animation-delay:${delay}s"/>`
        );
      }
    }
  }

  // Right side: 5x7 pixel font for config.name on a contribution-style square grid
  const bitmap = buildPixelNameBitmap(config.name);
  const bmpRows = bitmap.length; // 7
  const bmpCols = bitmap[0].length;
  const padX = 2;
  const padY = 2;
  const gCols = bmpCols + padX * 2;
  const gRows = bmpRows + padY * 2; // 11

  const gridAreaW = 798;
  const gPitch = Math.min(17.5, gridAreaW / gCols);
  const gSize = +(gPitch * 0.78).toFixed(2);
  const gridW = gCols * gPitch;
  const gX0 = 426 + Math.max(0, (gridAreaW - gridW) / 2);
  const gY0 = 66;

  const rand = seededRand(90210);
  const nameRects = [];
  for (let r = 0; r < gRows; r++) {
    for (let c = 0; c < gCols; c++) {
      const bx = c - padX;
      const by = r - padY;
      const isLetter =
        bx >= 0 && bx < bmpCols && by >= 0 && by < bmpRows && bitmap[by][bx] === 1;

      const x = +(gX0 + c * gPitch).toFixed(2);
      const y = +(gY0 + r * gPitch).toFixed(2);
      const initLevel = rand() < 0.45 ? 0 : rand() < 0.78 ? 1 : 2;
      const initFill = sq[initLevel];
      const colDelay = (c * 0.032).toFixed(3);
      const sweepDelay = (1.9 + c * 0.028).toFixed(3);

      // Base square (empty grid cell always present)
      nameRects.push(
        `<rect x="${x}" y="${y}" width="${gSize}" height="${gSize}" rx="3" fill="${sq[0]}"/>`
      );

      if (isLetter) {
        // Starts as random contribution shade, then lights up left-to-right into full accent, then soft sheen sweeps across
        nameRects.push(
          `<rect class="n-init" x="${x}" y="${y}" width="${gSize}" height="${gSize}" rx="3" fill="${initFill}" style="animation-delay:${colDelay}s"/>`
        );
        nameRects.push(
          `<rect class="n-lit" x="${x}" y="${y}" width="${gSize}" height="${gSize}" rx="3" fill="${sq[3]}" style="animation-delay:${colDelay}s"/>`
        );
        nameRects.push(
          `<rect class="n-sheen" x="${x}" y="${y}" width="${gSize}" height="${gSize}" rx="3" fill="${mode === "dark" ? "#FFFFFF" : sq[4]}" style="animation-delay:${sweepDelay}s"/>`
        );
      } else if (initLevel > 0) {
        // Random contribution graph square that fades away as the name emerges
        nameRects.push(
          `<rect class="n-bg" x="${x}" y="${y}" width="${gSize}" height="${gSize}" rx="3" fill="${initFill}" style="animation-delay:${colDelay}s"/>`
        );
      }
    }
  }

  const infoY = gY0 + gRows * gPitch + 46;

  const css = `
.p-sq {
  transform-box: fill-box;
  transform-origin: center;
  animation: pPop 12s cubic-bezier(.22,1,.36,1) infinite;
  animation-fill-mode: backwards;
}
@keyframes pPop {
  0%   { opacity: 0; transform: scale(0.3); }
  5%   { opacity: 1; transform: scale(1.06); }
  8%   { opacity: 1; transform: scale(1); }
  78%  { opacity: 1; transform: scale(1); }
  85%  { opacity: 0; transform: scale(0.4); }
  100% { opacity: 0; transform: scale(0.4); }
}

.n-bg, .n-init {
  opacity: 0;
  animation: nFadeOut 12s ease-in-out infinite;
  animation-fill-mode: backwards;
}
@keyframes nFadeOut {
  0%   { opacity: 0.9; }
  8%   { opacity: 0.9; }
  14%  { opacity: 0; }
  84%  { opacity: 0; }
  92%  { opacity: 0.9; }
  100% { opacity: 0.9; }
}

.n-lit {
  transform-box: fill-box;
  transform-origin: center;
  animation: nLightUp 12s cubic-bezier(.22,1,.36,1) infinite;
  animation-fill-mode: backwards;
}
@keyframes nLightUp {
  0%   { opacity: 0; transform: scale(0.6); }
  9%   { opacity: 0; transform: scale(0.6); }
  14%  { opacity: 1; transform: scale(1.08); }
  18%  { opacity: 1; transform: scale(1); }
  82%  { opacity: 1; transform: scale(1); }
  88%  { opacity: 0; transform: scale(0.6); }
  100% { opacity: 0; transform: scale(0.6); }
}

.n-sheen {
  animation: nSheen 12s ease-in-out infinite;
  animation-fill-mode: backwards;
  opacity: 0;
}
@keyframes nSheen {
  0%, 16% { opacity: 0; }
  21%     { opacity: 0.55; }
  27%     { opacity: 0; }
  56%     { opacity: 0; }
  61%     { opacity: 0.42; }
  67%     { opacity: 0; }
  100%    { opacity: 0; }
}

.meta-in {
  animation: metaFade 12s ease-out infinite;
  animation-fill-mode: backwards;
}
@keyframes metaFade {
  0%   { opacity: 0; transform: translateY(6px); }
  14%  { opacity: 0; transform: translateY(6px); }
  22%  { opacity: 1; transform: translateY(0); }
  84%  { opacity: 1; transform: translateY(0); }
  91%  { opacity: 0; transform: translateY(4px); }
  100% { opacity: 0; transform: translateY(4px); }
}
@media (prefers-reduced-motion: reduce) {
  .n-bg, .n-init, .n-sheen { opacity: 0 !important; }
  .n-lit, .p-sq, .meta-in { opacity: 1 !important; transform: none !important; }
}
`;

  const body = `
  <!-- Portrait frame -->
  <rect x="42" y="42" width="336" height="336" rx="10" fill="${theme.card}" stroke="${theme.border}" stroke-width="1.2"/>
  <g aria-label="Pixel mosaic portrait">
    ${portraitRects.join("\n    ")}
  </g>

  <!-- Right panel: pixel name on contribution grid -->
  <g aria-label="${esc(config.name)} pixel banner">
    ${nameRects.join("\n    ")}
  </g>

  <!-- Divider & Role / Location -->
  <line x1="426" y1="${infoY - 18}" x2="1224" y2="${infoY - 18}" stroke="${theme.border}" stroke-width="1"/>
  <g class="meta-in">
    <rect x="426" y="${infoY + 4}" width="12" height="12" rx="3" fill="${sq[3]}"/>
    <text x="450" y="${infoY + 17}" class="t-main" font-size="22" font-weight="700">${esc(config.role)}</text>

    <rect x="426" y="${infoY + 38}" width="10" height="10" rx="2.5" fill="${sq[2]}"/>
    <text x="448" y="${infoY + 48}" class="t-sec" font-size="16" font-weight="400">${esc(config.location)}</text>

    <rect x="612" y="${infoY + 38}" width="10" height="10" rx="2.5" fill="${sq[1]}"/>
    <text x="634" y="${infoY + 48}" class="t-sec" font-size="16" font-weight="400">@${esc(config.username)}</text>

    <!-- Mini legend on bottom right -->
    <text x="1086" y="${infoY + 47}" class="t-sec" font-size="11">Less</text>
    ${sq
      .map(
        (c, i) =>
          `<rect x="${1120 + i * 15}" y="${infoY + 37}" width="11" height="11" rx="2.5" fill="${c}"/>`
      )
      .join("")}
    <text x="1199" y="${infoY + 47}" class="t-sec" font-size="11">More</text>
  </g>
`;

  return wrapSvg({
    width: W,
    height: H,
    title: `${config.name} — ${config.role} (${config.location})`,
    css,
    body,
    theme,
  });
}

// ─── Card 2: About (git log --graph) ─────────────────────────────────────────

async function renderAboutCard(config, theme) {
  const W = 1280;
  const sq = theme.squares;
  const commits = config.about;

  // Pre-wrap each commit message to compute dynamic height cleanly
  const items = commits.map((c, idx) => {
    const hash = shortHash(c.message);
    const colonIdx = c.message.indexOf(":");
    const prefix = colonIdx > -1 ? c.message.slice(0, colonIdx + 1) : "";
    const rest = colonIdx > -1 ? c.message.slice(colonIdx + 1).trim() : c.message;
    const wrapped = wrapText(rest, 102);
    return { ...c, idx, hash, prefix, wrapped };
  });

  let cursorY = 88;
  const laidOut = items.map((item) => {
    const y = cursorY;
    const blockH = 26 + item.wrapped.length * 21 + 18;
    cursorY += blockH;
    return { ...item, y, blockH };
  });

  const H = cursorY + 24;
  const lineStartY = laidOut[0].y + 8;
  const lineEndY = laidOut[laidOut.length - 1].y + 8;
  const lineLen = Math.max(10, lineEndY - lineStartY);

  const commitMarkup = laidOut
    .map((item, i) => {
      const delay = (0.25 + i * 0.42).toFixed(2);
      const nodeColor = i === 0 ? sq[4] : sq[3];
      const headBadge =
        i === 0
          ? `<rect x="170" y="${item.y - 6}" width="122" height="22" rx="5" fill="${sq[3]}" opacity="0.16" stroke="${sq[3]}" stroke-width="1"/>
             <text x="180" y="${item.y + 9}" class="t-acc" font-size="12" font-weight="700">(HEAD -&gt; main)</text>`
          : "";
      const prefixX = i === 0 ? 304 : 172;

      const msgLines = item.wrapped
        .map(
          (line, li) =>
            `<text x="92" y="${item.y + 32 + li * 21}" class="t-sec" font-size="14">${esc(line)}</text>`
        )
        .join("\n      ");

      return `
    <g class="commit-row" style="animation-delay:${delay}s">
      <rect x="46" y="${item.y - 1}" width="14" height="14" rx="3.5" fill="${nodeColor}" stroke="${theme.card}" stroke-width="2"/>
      <text x="92" y="${item.y + 10}" class="t-acc" font-size="14" font-weight="700">${esc(item.hash)}</text>
      ${headBadge}
      <text x="${prefixX}" y="${item.y + 10}" class="t-main" font-size="14" font-weight="700">${esc(item.prefix)}</text>
      <text x="1238" y="${item.y + 10}" text-anchor="end" class="t-sec" font-size="12.5">${esc(item.date)}</text>
      ${msgLines}
    </g>`;
    })
    .join("\n");

  const css = `
.branch-line {
  stroke-dasharray: ${lineLen};
  stroke-dashoffset: 0;
  animation: drawBranch 13s cubic-bezier(.22,1,.36,1) infinite;
}
@keyframes drawBranch {
  0%   { stroke-dashoffset: ${lineLen}; }
  20%  { stroke-dashoffset: 0; }
  84%  { stroke-dashoffset: 0; }
  92%  { stroke-dashoffset: ${lineLen}; }
  100% { stroke-dashoffset: ${lineLen}; }
}
.commit-row {
  animation: commitPop 13s cubic-bezier(.22,1,.36,1) infinite;
  animation-fill-mode: backwards;
}
@keyframes commitPop {
  0%   { opacity: 0; transform: translateX(-10px); }
  5%   { opacity: 1; transform: translateX(0); }
  78%  { opacity: 1; transform: translateX(0); }
  85%  { opacity: 0; transform: translateX(-6px); }
  100% { opacity: 0; transform: translateX(-6px); }
}
`;

  const body = `
  <!-- Header bar -->
  <rect x="34" y="26" width="10" height="10" rx="2.5" fill="${sq[4]}"/>
  <rect x="49" y="26" width="10" height="10" rx="2.5" fill="${sq[3]}"/>
  <rect x="64" y="26" width="10" height="10" rx="2.5" fill="${sq[2]}"/>
  <text x="90" y="36" class="t-main" font-size="15" font-weight="700">$ git log --graph --abbrev-commit</text>
  <text x="1238" y="36" text-anchor="end" class="t-sec" font-size="12.5">ABOUT</text>
  <line x1="34" y1="54" x2="1246" y2="54" stroke="${theme.border}" stroke-width="1"/>

  <!-- Branch track -->
  <line x1="53" y1="${lineStartY}" x2="53" y2="${lineEndY}" stroke="${sq[0]}" stroke-width="3" stroke-linecap="round"/>
  <line class="branch-line" x1="53" y1="${lineStartY}" x2="53" y2="${lineEndY}" stroke="${sq[3]}" stroke-width="3" stroke-linecap="round"/>

  ${commitMarkup}
`;

  return wrapSvg({
    width: W,
    height: H,
    title: `About ${config.name} — git log`,
    css,
    body,
    theme,
  });
}

// ─── Card 3: Stack (8 square tiles per row, flipping in one by one) ──────────

async function renderStackCard(config, theme) {
  const W = 1280;
  const sq = theme.squares;
  const cols = 8;
  const tileW = 136;
  const tileH = 114;
  const gapX = 16;
  const gapY = 16;
  const rows = Math.ceil(config.stack.length / cols);
  const gridW = cols * tileW + (cols - 1) * gapX;
  const startX = (W - gridW) / 2;
  const startY = 72;
  const H = startY + rows * tileH + (rows - 1) * gapY + 32;

  const tiles = config.stack
    .map((item, i) => {
      const r = Math.floor(i / cols);
      const c = i % cols;
      const x = startX + c * (tileW + gapX);
      const y = startY + r * (tileH + gapY);
      const delay = (i * 0.095).toFixed(3);
      const pipColor = sq[1 + ((i + 1) % 4)];

      return `
    <g class="tile" style="animation-delay:${delay}s">
      <rect x="${x}" y="${y}" width="${tileW}" height="${tileH}" rx="12" fill="${sq[0]}" fill-opacity="0.45" stroke="${theme.border}" stroke-width="1.2"/>
      <rect x="${x + tileW - 18}" y="${y + 10}" width="8" height="8" rx="2" fill="${pipColor}"/>
      ${renderIcon(item.icon, 36, theme.text, x + (tileW - 36) / 2, y + 24)}
      <text x="${x + tileW / 2}" y="${y + 88}" text-anchor="middle" class="t-main" font-size="13" font-weight="700">${esc(item.name)}</text>
    </g>`;
    })
    .join("\n");

  const css = `
.tile {
  transform-box: fill-box;
  transform-origin: center;
  animation: tileFlip 12s cubic-bezier(.22,1,.36,1) infinite;
  animation-fill-mode: backwards;
}
@keyframes tileFlip {
  0%   { opacity: 0; transform: scaleX(0.05) scaleY(0.92); }
  6%   { opacity: 1; transform: scaleX(1.03) scaleY(1); }
  9%   { opacity: 1; transform: scaleX(1) scaleY(1); }
  78%  { opacity: 1; transform: scaleX(1) scaleY(1); }
  85%  { opacity: 0; transform: scaleX(0.05) scaleY(0.92); }
  100% { opacity: 0; transform: scaleX(0.05) scaleY(0.92); }
}
`;

  const body = `
  <rect x="34" y="25" width="12" height="12" rx="3" fill="${sq[3]}"/>
  <text x="56" y="36" class="t-main" font-size="16" font-weight="700">TECH STACK</text>
  <text x="1246" y="36" text-anchor="end" class="t-sec" font-size="12.5">${config.stack.length} tools &amp; languages</text>
  <line x1="34" y1="52" x2="1246" y2="52" stroke="${theme.border}" stroke-width="1"/>
  ${tiles}
`;

  return wrapSvg({
    width: W,
    height: H,
    title: `${config.name} — Tech Stack`,
    css,
    body,
    theme,
  });
}

// ─── Card 4: Stats (630 x 340, stacked square towers on log scale) ────────────

async function renderStatsCard(gh, theme) {
  const W = 630;
  const H = 340;
  const sq = theme.squares;

  const metrics = [
    { label: "Commits", value: gh.commits || 0 },
    { label: "PRs", value: gh.prs || 0 },
    { label: "Issues", value: gh.issues || 0 },
    { label: "Stars", value: gh.stars || 0 },
    { label: "Repos", value: gh.repos || 0 },
  ];

  const MAX_BLOCKS = 9;
  const maxVal = Math.max(10, ...metrics.map((m) => m.value));
  const logMax = Math.log10(maxVal + 1);

  const blockW = 64;
  const blockH = 15;
  const blockGap = 4;
  const baseY = 276;
  const colSpacing = 110;
  const startX = (W - (metrics.length - 1) * colSpacing - blockW) / 2;

  const shadeRamp = samplePalette([sq[1], sq[2], sq[3], sq[4]], MAX_BLOCKS);

  const towers = metrics
    .map((m, ci) => {
      const x = startX + ci * colSpacing;
      const blocks =
        m.value <= 0
          ? 0
          : Math.max(
              1,
              Math.min(
                MAX_BLOCKS,
                Math.round((Math.log10(m.value + 1) / logMax) * MAX_BLOCKS)
              )
            );

      const rects = [];
      // Ghost slots
      for (let b = 0; b < MAX_BLOCKS; b++) {
        const y = baseY - (b + 1) * (blockH + blockGap);
        rects.push(
          `<rect x="${x}" y="${y}" width="${blockW}" height="${blockH}" rx="3.5" fill="${sq[0]}" opacity="0.55"/>`
        );
      }

      // Active falling blocks
      for (let b = 0; b < blocks; b++) {
        const y = baseY - (b + 1) * (blockH + blockGap);
        const delay = (ci * 0.16 + b * 0.08).toFixed(3);
        const fill = shadeRamp[b];
        rects.push(
          `<rect class="blk" x="${x}" y="${y}" width="${blockW}" height="${blockH}" rx="3.5" fill="${fill}" style="animation-delay:${delay}s"/>`
        );
      }

      const topY = baseY - blocks * (blockH + blockGap) - 10;
      const numDelay = (ci * 0.16 + blocks * 0.08 + 0.12).toFixed(3);

      return `
    <g>
      ${rects.join("\n      ")}
      <text class="val t-main" x="${x + blockW / 2}" y="${topY}" text-anchor="middle" font-size="16" font-weight="700" style="animation-delay:${numDelay}s">${formatNumber(m.value)}</text>
      <text x="${x + blockW / 2}" y="304" text-anchor="middle" class="t-sec" font-size="13" font-weight="700">${esc(m.label)}</text>
    </g>`;
    })
    .join("\n");

  const sampleBadge = gh.isSample
    ? `<rect x="500" y="20" width="102" height="22" rx="6" fill="${sq[0]}" stroke="${theme.border}" stroke-width="1"/>
       <text x="551" y="35" text-anchor="middle" class="t-sec" font-size="11" font-weight="700">Sample data</text>`
    : `<text x="602" y="36" text-anchor="end" class="t-sec" font-size="12">log scale</text>`;

  const css = `
.blk {
  transform-box: fill-box;
  transform-origin: center;
  animation: blockDrop 12s cubic-bezier(.22,1,.36,1) infinite;
  animation-fill-mode: backwards;
}
@keyframes blockDrop {
  0%   { opacity: 0; transform: translateY(-22px) scale(0.85); }
  5%   { opacity: 1; transform: translateY(2px) scale(1); }
  8%   { opacity: 1; transform: translateY(0) scale(1); }
  78%  { opacity: 1; transform: translateY(0) scale(1); }
  85%  { opacity: 0; transform: translateY(8px) scale(0.85); }
  100% { opacity: 0; transform: translateY(8px) scale(0.85); }
}
.val {
  animation: valPop 12s ease-out infinite;
  animation-fill-mode: backwards;
}
@keyframes valPop {
  0%   { opacity: 0; transform: translateY(-6px); }
  6%   { opacity: 1; transform: translateY(0); }
  78%  { opacity: 1; transform: translateY(0); }
  84%  { opacity: 0; transform: translateY(-4px); }
  100% { opacity: 0; transform: translateY(-4px); }
}
`;

  const body = `
  <rect x="28" y="25" width="12" height="12" rx="3" fill="${sq[3]}"/>
  <text x="50" y="36" class="t-main" font-size="16" font-weight="700">GITHUB STATS</text>
  ${sampleBadge}
  <line x1="28" y1="52" x2="602" y2="52" stroke="${theme.border}" stroke-width="1"/>
  ${towers}
`;

  return wrapSvg({
    width: W,
    height: H,
    title: `GitHub Stats — Commits ${gh.commits}, PRs ${gh.prs}, Issues ${gh.issues}, Stars ${gh.stars}, Repos ${gh.repos}`,
    css,
    body,
    theme,
  });
}

// ─── Card 5: Languages (630 x 340, 10x10 = 100% square grid + legend) ─────────

async function renderLanguagesCard(gh, theme) {
  const W = 630;
  const H = 340;
  const sq = theme.squares;

  const rawLangs = (gh.languages || []).filter((l) => l.size > 0);
  const totalSize = rawLangs.reduce((s, l) => s + l.size, 0) || 1;

  // Top 4 + Other (or top 5 if <=5)
  let top = [];
  if (rawLangs.length <= 5) {
    top = rawLangs.map((l) => ({ name: l.name, size: l.size }));
  } else {
    top = rawLangs.slice(0, 4).map((l) => ({ name: l.name, size: l.size }));
    const otherSize = rawLangs.slice(4).reduce((s, l) => s + l.size, 0);
    if (otherSize > 0) top.push({ name: "Other", size: otherSize });
  }

  // Largest-remainder rounding so squares sum to exactly 100
  const exact = top.map((l) => ({
    ...l,
    exactPct: (l.size / totalSize) * 100,
    pct: Math.floor((l.size / totalSize) * 100),
  }));
  let rem = 100 - exact.reduce((s, l) => s + l.pct, 0);
  const byFrac = [...exact].sort(
    (a, b) => b.exactPct - b.pct - (a.exactPct - a.pct)
  );
  for (let i = 0; i < rem && i < byFrac.length; i++) {
    byFrac[i].pct += 1;
  }

  // Distinct square shades from the theme accent ramp
  const langColors = [sq[4], sq[3], sq[2], sq[1], theme.secondary];
  const segments = exact.map((l, idx) => ({
    ...l,
    fill: langColors[idx % langColors.length],
  }));

  // Build 100-cell list
  const cells = [];
  for (const seg of segments) {
    for (let k = 0; k < seg.pct; k++) {
      cells.push(seg.fill);
    }
  }
  while (cells.length < 100) cells.push(sq[0]);

  const gX0 = 32;
  const gY0 = 78;
  const pitch = 23;
  const size = 19;

  const gridRects = [];
  for (let i = 0; i < 100; i++) {
    const r = Math.floor(i / 10);
    const c = i % 10;
    const x = gX0 + c * pitch;
    const y = gY0 + r * pitch;
    const delay = (i * 0.018).toFixed(3);
    gridRects.push(
      `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="3.5" fill="${sq[0]}" opacity="0.65"/>`
    );
    gridRects.push(
      `<rect class="l-sq" x="${x}" y="${y}" width="${size}" height="${size}" rx="3.5" fill="${cells[i]}" style="animation-delay:${delay}s"/>`
    );
  }

  const legendMarkup = segments
    .map((seg, idx) => {
      const y = 96 + idx * 42;
      const delay = (0.3 + idx * 0.16).toFixed(2);
      return `
    <g class="leg-row" style="animation-delay:${delay}s">
      <rect x="292" y="${y - 12}" width="16" height="16" rx="4" fill="${seg.fill}"/>
      <text x="318" y="${y + 1}" class="t-main" font-size="14.5" font-weight="700">${esc(seg.name)}</text>
      <text x="598" y="${y + 1}" text-anchor="end" class="t-sec" font-size="14.5" font-weight="700">${seg.pct}%</text>
      <line x1="292" y1="${y + 14}" x2="598" y2="${y + 14}" stroke="${theme.border}" stroke-width="1" opacity="0.7"/>
    </g>`;
    })
    .join("\n");

  const sampleBadge = gh.isSample
    ? `<rect x="500" y="20" width="102" height="22" rx="6" fill="${sq[0]}" stroke="${theme.border}" stroke-width="1"/>
       <text x="551" y="35" text-anchor="middle" class="t-sec" font-size="11" font-weight="700">Sample data</text>`
    : `<text x="602" y="36" text-anchor="end" class="t-sec" font-size="12">1 square = 1%</text>`;

  const css = `
.l-sq {
  transform-box: fill-box;
  transform-origin: center;
  animation: lPop 12s cubic-bezier(.22,1,.36,1) infinite;
  animation-fill-mode: backwards;
}
@keyframes lPop {
  0%   { opacity: 0; transform: scale(0.3); }
  4%   { opacity: 1; transform: scale(1.08); }
  7%   { opacity: 1; transform: scale(1); }
  78%  { opacity: 1; transform: scale(1); }
  85%  { opacity: 0; transform: scale(0.4); }
  100% { opacity: 0; transform: scale(0.4); }
}
.leg-row {
  animation: legIn 12s ease-out infinite;
  animation-fill-mode: backwards;
}
@keyframes legIn {
  0%   { opacity: 0; transform: translateX(8px); }
  7%   { opacity: 1; transform: translateX(0); }
  78%  { opacity: 1; transform: translateX(0); }
  85%  { opacity: 0; transform: translateX(6px); }
  100% { opacity: 0; transform: translateX(6px); }
}
`;

  const body = `
  <rect x="28" y="25" width="12" height="12" rx="3" fill="${sq[3]}"/>
  <text x="50" y="36" class="t-main" font-size="16" font-weight="700">TOP LANGUAGES</text>
  ${sampleBadge}
  <line x1="28" y1="52" x2="602" y2="52" stroke="${theme.border}" stroke-width="1"/>

  <g aria-label="10 by 10 language grid">
    ${gridRects.join("\n    ")}
  </g>
  <g aria-label="Language legend">
    ${legendMarkup}
  </g>
`;

  return wrapSvg({
    width: W,
    height: H,
    title: `Top Languages — ${segments.map((s) => `${s.name} ${s.pct}%`).join(", ")}`,
    css,
    body,
    theme,
  });
}

// ─── Card 6: Streak (1280 x 300, full year graph + longest streak highlight) ─

async function renderStreakCard(gh, mode, theme) {
  const W = 1280;
  const H = 300;
  const sq = theme.squares;
  const stats = computeStreaks(gh.calendar);

  const levelIndex = {
    NONE: 0,
    FIRST_QUARTILE: 1,
    SECOND_QUARTILE: 2,
    THIRD_QUARTILE: 3,
    FOURTH_QUARTILE: 4,
  };

  const gX0 = 36;
  const gY0 = 96;
  const pitch = 15.5;
  const size = 12.2;
  const weeks = gh.calendar.weeks;

  // Month labels above the graph
  const monthNames = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];
  const monthLabels = [];
  let lastMonth = -1;
  for (let w = 0; w < weeks.length; w++) {
    const firstDay = weeks[w].days[0];
    if (!firstDay) continue;
    const m = parseInt(firstDay.date.slice(5, 7), 10) - 1;
    if (m !== lastMonth) {
      lastMonth = m;
      const x = +(gX0 + w * pitch).toFixed(1);
      monthLabels.push(
        `<text x="${x}" y="${gY0 - 12}" class="t-sec" font-size="11">${monthNames[m]}</text>`
      );
    }
  }

  const dayRects = [];
  const streakRects = [];
  for (let w = 0; w < weeks.length; w++) {
    const days = weeks[w].days;
    for (let d = 0; d < days.length; d++) {
      const cell = days[d];
      const x = +(gX0 + w * pitch).toFixed(1);
      const y = +(gY0 + d * pitch).toFixed(1);
      const lvl = levelIndex[cell.level] ?? (cell.count > 0 ? 2 : 0);
      const fill = sq[lvl];
      const baseDelay = (w * 0.026).toFixed(3);

      dayRects.push(
        `<rect class="c-sq" x="${x}" y="${y}" width="${size}" height="${size}" rx="2.8" fill="${fill}" style="animation-delay:${baseDelay}s"/>`
      );

      if (stats.longest.dateToOrder.has(cell.date)) {
        const order = stats.longest.dateToOrder.get(cell.date);
        const sDelay = (1.85 + order * 0.06).toFixed(3);
        streakRects.push(
          `<rect class="s-sq" x="${x}" y="${y}" width="${size}" height="${size}" rx="2.8" fill="${sq[4]}" stroke="${mode === "dark" ? "#FBF3EC" : "#1E0B0C"}" stroke-width="1.3" style="animation-delay:${sDelay}s"/>`
        );
      }
    }
  }

  const sampleBadge = gh.isSample
    ? `<rect x="1144" y="20" width="102" height="22" rx="6" fill="${sq[0]}" stroke="${theme.border}" stroke-width="1"/>
       <text x="1195" y="35" text-anchor="middle" class="t-sec" font-size="11" font-weight="700">Sample data</text>`
    : `<text x="1246" y="36" text-anchor="end" class="t-sec" font-size="12">${esc(formatShortDate(stats.firstDate))} – ${esc(formatShortDate(stats.lastDate))}</text>`;

  const totalRange = `${formatMonthDay(stats.firstDate)} – ${formatMonthDay(stats.lastDate)}`;
  const curRange =
    stats.current.length > 0
      ? `${formatMonthDay(stats.current.startDate)} – ${formatMonthDay(stats.current.endDate)}`
      : "No active streak";
  const longRange =
    stats.longest.length > 0
      ? `${formatMonthDay(stats.longest.startDate)} – ${formatMonthDay(stats.longest.endDate)}`
      : "—";

  const css = `
.c-sq {
  transform-box: fill-box;
  transform-origin: center;
  animation: calPop 13s cubic-bezier(.22,1,.36,1) infinite;
  animation-fill-mode: backwards;
}
@keyframes calPop {
  0%   { opacity: 0; transform: scale(0.35); }
  4%   { opacity: 1; transform: scale(1); }
  80%  { opacity: 1; transform: scale(1); }
  87%  { opacity: 0; transform: scale(0.45); }
  100% { opacity: 0; transform: scale(0.45); }
}
.s-sq {
  transform-box: fill-box;
  transform-origin: center;
  animation: streakLit 13s cubic-bezier(.22,1,.36,1) infinite;
  animation-fill-mode: backwards;
}
@keyframes streakLit {
  0%   { opacity: 0; transform: scale(0.5); }
  4%   { opacity: 1; transform: scale(1.22); }
  8%   { opacity: 1; transform: scale(1); }
  74%  { opacity: 1; transform: scale(1); }
  80%  { opacity: 0; transform: scale(0.6); }
  100% { opacity: 0; transform: scale(0.6); }
}
.st-box {
  animation: stIn 13s ease-out infinite;
  animation-fill-mode: backwards;
}
@keyframes stIn {
  0%   { opacity: 0; transform: translateX(10px); }
  7%   { opacity: 1; transform: translateX(0); }
  80%  { opacity: 1; transform: translateX(0); }
  87%  { opacity: 0; transform: translateX(6px); }
  100% { opacity: 0; transform: translateX(6px); }
}
`;

  const body = `
  <rect x="34" y="25" width="12" height="12" rx="3" fill="${sq[3]}"/>
  <text x="56" y="36" class="t-main" font-size="16" font-weight="700">CONTRIBUTIONS &amp; STREAK</text>
  ${sampleBadge}
  <line x1="34" y1="52" x2="1246" y2="52" stroke="${theme.border}" stroke-width="1"/>

  <!-- Contribution calendar -->
  <g aria-label="Full year contribution calendar">
    ${monthLabels.join("\n    ")}
    ${dayRects.join("\n    ")}
    ${streakRects.join("\n    ")}
  </g>

  <!-- Legend below calendar -->
  <rect x="36" y="228" width="11" height="11" rx="2.5" fill="${sq[4]}" stroke="${mode === "dark" ? "#FBF3EC" : "#1E0B0C"}" stroke-width="1.1"/>
  <text x="54" y="238" class="t-sec" font-size="11.5">Longest streak highlighted</text>
  <text x="698" y="238" class="t-sec" font-size="11">Less</text>
  ${sq
    .map(
      (c, i) =>
        `<rect x="${732 + i * 15}" y="228" width="11" height="11" rx="2.5" fill="${c}"/>`
    )
    .join("")}
  <text x="812" y="238" class="t-sec" font-size="11">More</text>

  <!-- Right stat boxes -->
  <g class="st-box" style="animation-delay:0.4s">
    <rect x="886" y="72" width="360" height="60" rx="10" fill="${sq[0]}" fill-opacity="0.4" stroke="${theme.border}" stroke-width="1.2"/>
    <text x="906" y="96" class="t-sec" font-size="11.5" font-weight="700">TOTAL CONTRIBUTIONS</text>
    <text x="906" y="118" class="t-sec" font-size="11.5">${esc(totalRange)}</text>
    <text x="1226" y="112" text-anchor="end" class="t-main" font-size="24" font-weight="700">${formatNumber(stats.totalContributions)}</text>
  </g>

  <g class="st-box" style="animation-delay:0.65s">
    <rect x="886" y="142" width="360" height="60" rx="10" fill="${sq[0]}" fill-opacity="0.4" stroke="${theme.border}" stroke-width="1.2"/>
    <text x="906" y="166" class="t-sec" font-size="11.5" font-weight="700">CURRENT STREAK</text>
    <text x="906" y="188" class="t-sec" font-size="11.5">${esc(curRange)}</text>
    <text x="1226" y="182" text-anchor="end" class="t-main" font-size="24" font-weight="700">${stats.current.length}d</text>
  </g>

  <g class="st-box" style="animation-delay:0.9s">
    <rect x="886" y="212" width="360" height="60" rx="10" fill="${sq[3]}" fill-opacity="0.12" stroke="${sq[3]}" stroke-width="1.4"/>
    <text x="906" y="236" class="t-acc" font-size="11.5" font-weight="700">LONGEST STREAK</text>
    <text x="906" y="258" class="t-sec" font-size="11.5">${esc(longRange)}</text>
    <text x="1226" y="252" text-anchor="end" class="t-hi" font-size="24" font-weight="700">${stats.longest.length}d</text>
  </g>
`;

  return wrapSvg({
    width: W,
    height: H,
    title: `Contributions & Streak — Total ${stats.totalContributions}, Current ${stats.current.length} days, Longest ${stats.longest.length} days`,
    css,
    body,
    theme,
  });
}

// ─── Card 7a: Projects Heading Card (1280 x 76) ──────────────────────────────

async function renderProjectsHeadingCard(config, theme) {
  const W = 1280;
  const H = 76;
  const sq = theme.squares;

  const strip = Array.from({ length: 8 }, (_, i) => {
    const x = 1110 + i * 16;
    const delay = (i * 0.08).toFixed(2);
    const fill = sq[1 + (i % 4)];
    return `<rect class="h-sq" x="${x}" y="32" width="12" height="12" rx="3" fill="${fill}" style="animation-delay:${delay}s"/>`;
  }).join("");

  const css = `
.h-sq {
  transform-box: fill-box;
  transform-origin: center;
  animation: hPop 11s cubic-bezier(.22,1,.36,1) infinite;
  animation-fill-mode: backwards;
}
@keyframes hPop {
  0%   { opacity: 0; transform: scale(0.3); }
  7%   { opacity: 1; transform: scale(1); }
  80%  { opacity: 1; transform: scale(1); }
  88%  { opacity: 0; transform: scale(0.3); }
  100% { opacity: 0; transform: scale(0.3); }
}
`;

  const body = `
  <rect x="34" y="31" width="14" height="14" rx="3.5" fill="${sq[3]}"/>
  <text x="58" y="44" class="t-main" font-size="18" font-weight="700">PROJECTS</text>
  <text x="174" y="43" class="t-sec" font-size="13.5">${config.projects.length} shipped apps · select a card to open</text>
  ${strip}
`;

  return wrapSvg({
    width: W,
    height: H,
    title: "Featured Projects",
    css,
    body,
    theme,
  });
}

// ─── Card 7b: Individual Project Card (630 x 232) ────────────────────────────

async function renderProjectCard(project, index, theme) {
  const W = 630;
  const H = 232;
  const sq = theme.squares;

  const descLines = wrapText(project.description, 58).slice(0, 3);
  const badgeW = Math.max(96, project.linkLabel.length * 8.2 + 24);
  const badgeX = W - 28 - badgeW;

  // Decorative 4x2 mini square pattern on top-left beside title
  const miniSquares = Array.from({ length: 4 }, (_, i) => {
    const x = 28 + (i % 2) * 11;
    const y = 26 + Math.floor(i / 2) * 11;
    const delay = (index * 0.15 + i * 0.09).toFixed(2);
    const fill = sq[1 + ((i + index) % 4)];
    return `<rect class="m-sq" x="${x}" y="${y}" width="8.5" height="8.5" rx="2" fill="${fill}" style="animation-delay:${delay}s"/>`;
  }).join("");

  // Tag chips
  let tagX = 28;
  const tagChips = project.tags
    .map((tag, ti) => {
      const tw = tag.length * 7.6 + 18;
      const x = tagX;
      tagX += tw + 8;
      const delay = (0.35 + ti * 0.1).toFixed(2);
      return `<g class="p-in" style="animation-delay:${delay}s">
        <rect x="${x}" y="182" width="${tw.toFixed(1)}" height="24" rx="6" fill="${sq[0]}" fill-opacity="0.7" stroke="${theme.border}" stroke-width="1"/>
        <text x="${(x + tw / 2).toFixed(1)}" y="198" text-anchor="middle" class="t-sec" font-size="11.5" font-weight="700">${esc(tag)}</text>
      </g>`;
    })
    .join("\n    ");

  const css = `
.m-sq {
  transform-box: fill-box;
  transform-origin: center;
  animation: mPop 12s cubic-bezier(.22,1,.36,1) infinite;
  animation-fill-mode: backwards;
}
@keyframes mPop {
  0%   { opacity: 0; transform: scale(0.25); }
  7%   { opacity: 1; transform: scale(1); }
  80%  { opacity: 1; transform: scale(1); }
  87%  { opacity: 0; transform: scale(0.35); }
  100% { opacity: 0; transform: scale(0.35); }
}
.p-in {
  animation: pFade 12s ease-out infinite;
  animation-fill-mode: backwards;
}
@keyframes pFade {
  0%   { opacity: 0; transform: translateY(6px); }
  8%   { opacity: 1; transform: translateY(0); }
  80%  { opacity: 1; transform: translateY(0); }
  87%  { opacity: 0; transform: translateY(4px); }
  100% { opacity: 0; transform: translateY(4px); }
}
`;

  const body = `
  ${miniSquares}
  <text x="60" y="42" class="t-main" font-size="18" font-weight="700">${esc(project.name)}</text>

  <rect x="${badgeX.toFixed(1)}" y="24" width="${badgeW.toFixed(1)}" height="24" rx="6" fill="${sq[3]}" fill-opacity="0.14" stroke="${sq[3]}" stroke-width="1"/>
  <text x="${(badgeX + badgeW / 2).toFixed(1)}" y="40" text-anchor="middle" class="t-acc" font-size="11.5" font-weight="700">${esc(project.linkLabel)}</text>

  <line x1="28" y1="62" x2="602" y2="62" stroke="${theme.border}" stroke-width="1"/>

  <g class="p-in" style="animation-delay:0.15s">
    ${descLines
      .map(
        (line, li) =>
          `<text x="28" y="${90 + li * 21}" class="t-sec" font-size="13.5">${esc(line)}</text>`
      )
      .join("\n    ")}
  </g>

  <g class="p-in" style="animation-delay:0.25s">
    <rect x="28" y="155" width="11" height="11" rx="3" fill="${project.languageColor || sq[3]}"/>
    <text x="47" y="165" class="t-main" font-size="12.5" font-weight="700">${esc(project.language)}</text>
  </g>

  ${tagChips}
`;

  return wrapSvg({
    width: W,
    height: H,
    title: `${project.name} — ${project.description}`,
    css,
    body,
    theme,
  });
}

// ─── Card 8: Link Button Card (300 x 88) ─────────────────────────────────────

async function renderLinkCard(link, index, theme) {
  const W = 300;
  const H = 88;
  const sq = theme.squares;
  const delay = (index * 0.14).toFixed(2);
  const handleFontSize = link.handle.length > 20 ? 11 : 12.5;

  const css = `
.lk-sq {
  transform-box: fill-box;
  transform-origin: center;
  animation: lkPop 11s cubic-bezier(.22,1,.36,1) infinite;
  animation-fill-mode: backwards;
}
@keyframes lkPop {
  0%   { opacity: 0; transform: scale(0.4); }
  7%   { opacity: 1; transform: scale(1); }
  80%  { opacity: 1; transform: scale(1); }
  88%  { opacity: 0; transform: scale(0.4); }
  100% { opacity: 0; transform: scale(0.4); }
}
.lk-txt {
  animation: lkIn 11s ease-out infinite;
  animation-fill-mode: backwards;
}
@keyframes lkIn {
  0%   { opacity: 0; transform: translateX(6px); }
  8%   { opacity: 1; transform: translateX(0); }
  80%  { opacity: 1; transform: translateX(0); }
  88%  { opacity: 0; transform: translateX(4px); }
  100% { opacity: 0; transform: translateX(4px); }
}
`;

  const body = `
  <g class="lk-sq" style="animation-delay:${delay}s">
    <rect x="18" y="18" width="52" height="52" rx="11" fill="${sq[0]}" fill-opacity="0.7" stroke="${theme.border}" stroke-width="1.2"/>
    ${renderIcon(link.icon, 26, sq[3], 31, 31)}
  </g>
  <g class="lk-txt" style="animation-delay:${(index * 0.14 + 0.1).toFixed(2)}s">
    <text x="84" y="41" class="t-main" font-size="16" font-weight="700">${esc(link.label)}</text>
    <text x="84" y="61" class="t-sec" font-size="${handleFontSize}">${esc(link.handle)}</text>
  </g>
  <rect class="lk-sq" x="272" y="18" width="10" height="10" rx="2.5" fill="${sq[1 + (index % 4)]}" style="animation-delay:${(index * 0.14 + 0.18).toFixed(2)}s"/>
`;

  return wrapSvg({
    width: W,
    height: H,
    title: `${link.label} — ${link.handle}`,
    css,
    body,
    theme,
  });
}

// ─── Card 9: Footer (1280 x 116) ─────────────────────────────────────────────

async function renderFooterCard(theme) {
  const W = 1280;
  const H = 116;
  const sq = theme.squares;

  const barCount = 38;
  const barX0 = 36;
  const barY = 58;
  const pitch = 21;
  const size = 16;

  const barSquares = Array.from({ length: barCount }, (_, i) => {
    const x = barX0 + i * pitch;
    const delay = (0.35 + i * 0.045).toFixed(3);
    const fill = sq[1 + Math.min(3, Math.floor((i / barCount) * 4))];
    return `
    <rect x="${x}" y="${barY}" width="${size}" height="${size}" rx="3.5" fill="${sq[0]}"/>
    <rect class="f-sq" x="${x}" y="${barY}" width="${size}" height="${size}" rx="3.5" fill="${fill}" style="animation-delay:${delay}s"/>`;
  }).join("");

  const doneDelay = (0.35 + barCount * 0.045 + 0.1).toFixed(2);

  const css = `
.f-sq {
  transform-box: fill-box;
  transform-origin: center;
  animation: fFill 11s cubic-bezier(.22,1,.36,1) infinite;
  animation-fill-mode: backwards;
}
@keyframes fFill {
  0%   { opacity: 0; transform: scale(0.3); }
  5%   { opacity: 1; transform: scale(1.06); }
  8%   { opacity: 1; transform: scale(1); }
  78%  { opacity: 1; transform: scale(1); }
  85%  { opacity: 0; transform: scale(0.35); }
  100% { opacity: 0; transform: scale(0.35); }
}
.f-done {
  animation: fDone 11s ease-out infinite;
  animation-fill-mode: backwards;
}
@keyframes fDone {
  0%   { opacity: 0; transform: translateX(8px); }
  6%   { opacity: 1; transform: translateX(0); }
  76%  { opacity: 1; transform: translateX(0); }
  83%  { opacity: 0; transform: translateX(4px); }
  100% { opacity: 0; transform: translateX(4px); }
}
`;

  const body = `
  <rect x="36" y="25" width="10" height="10" rx="2.5" fill="${sq[3]}"/>
  <text x="56" y="35" class="t-main" font-size="15" font-weight="700">$ git push origin main</text>

  <g aria-label="Progress squares">
    ${barSquares}
  </g>

  <g class="f-done" style="animation-delay:${doneDelay}s">
    <rect x="860" y="54" width="12" height="12" rx="3" fill="${sq[4]}"/>
    <text x="882" y="72" class="t-main" font-size="16" font-weight="700">Everything up-to-date</text>
  </g>
`;

  return wrapSvg({
    width: W,
    height: H,
    title: "git push origin main — Everything up-to-date",
    css,
    body,
    theme,
  });
}

// ─── README.md Generator ─────────────────────────────────────────────────────

function pictureTag(cardName, alt, width) {
  return `<picture><source media="(prefers-color-scheme: dark)" srcset="./profile/cards/${cardName}-dark.svg"><source media="(prefers-color-scheme: light)" srcset="./profile/cards/${cardName}-light.svg"><img alt="${esc(alt)}" src="./profile/cards/${cardName}-light.svg" width="${width}"></picture>`;
}

function generateReadme(config) {
  const projCards = config.projects.map(
    (p) =>
      `<a href="${p.url}">${pictureTag(`project-${p.id}`, `${p.name} — ${p.description}`, "49%")}</a>`
  );

  const linkCards = config.links.map(
    (l) =>
      `<a href="${l.url}">${pictureTag(`link-${l.id}`, `${l.label}: ${l.handle}`, "23%")}</a>`
  );

  return `<!-- Auto-generated by profile/render.mjs — edit profile/config.json instead -->

<p align="center">
  ${pictureTag("header", `${config.name} — ${config.role} in ${config.location}`, "100%")}
</p>

<p align="center">
  ${pictureTag("about", `About ${config.name} — git log`, "100%")}
</p>

<p align="center">
  ${pictureTag("stack", `${config.name}'s Tech Stack`, "100%")}
</p>

<p align="center">
  ${pictureTag("stats", `${config.name}'s GitHub Stats`, "49%")}
  ${pictureTag("languages", `${config.name}'s Top Languages`, "49%")}
</p>

<p align="center">
  ${pictureTag("streak", `${config.name}'s Contributions and Streak`, "100%")}
</p>

<p align="center">
  ${pictureTag("projects-heading", "Projects", "100%")}
</p>

<p align="center">
  ${projCards[0]}
  ${projCards[1]}
</p>

<p align="center">
  ${projCards[2]}
  ${projCards[3]}
</p>

<p align="center">
  ${linkCards.join("\n  ")}
</p>

<p align="center">
  ${pictureTag("footer", "git push origin main — Everything up-to-date", "100%")}
</p>
`;
}

// ─── Main ────────────────────────────────────────────────────────────────────

async function main() {
  const config = JSON.parse(await fs.readFile(CONFIG_PATH, "utf8"));
  [regularFontBuffer, boldFontBuffer] = await Promise.all([
    fs.readFile(FONT_REGULAR_PATH),
    fs.readFile(FONT_BOLD_PATH),
  ]);

  const [portraitGrid, gh] = await Promise.all([
    buildPortraitGrid(config.avatar),
    loadGitHubData(config.username),
  ]);

  await fs.mkdir(CARDS_DIR, { recursive: true });

  const written = [];
  for (const mode of ["light", "dark"]) {
    const theme = config.colors[mode];

    const tasks = [
      ["header", renderHeaderCard(config, portraitGrid, mode, theme)],
      ["about", renderAboutCard(config, theme)],
      ["stack", renderStackCard(config, theme)],
      ["stats", renderStatsCard(gh, theme)],
      ["languages", renderLanguagesCard(gh, theme)],
      ["streak", renderStreakCard(gh, mode, theme)],
      ["projects-heading", renderProjectsHeadingCard(config, theme)],
      ...config.projects.map((p, i) => [
        `project-${p.id}`,
        renderProjectCard(p, i, theme),
      ]),
      ...config.links.map((l, i) => [
        `link-${l.id}`,
        renderLinkCard(l, i, theme),
      ]),
      ["footer", renderFooterCard(theme)],
    ];

    for (const [name, promise] of tasks) {
      const svg = await promise;
      const outFile = path.join(CARDS_DIR, `${name}-${mode}.svg`);
      await fs.writeFile(outFile, svg, "utf8");
      written.push(path.relative(ROOT, outFile));
    }
  }

  const readme = generateReadme(config);
  await fs.writeFile(README_PATH, readme, "utf8");

  console.log(
    `Rendered ${written.length} SVG cards (${gh.isSample ? "sample data" : "live GitHub data"}) and updated README.md.`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
