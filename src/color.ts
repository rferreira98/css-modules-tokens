import { deflateSync } from "node:zlib";

export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

const NAMED = (
  "aliceblue:f0f8ff,antiquewhite:faebd7,aqua:00ffff,aquamarine:7fffd4,azure:f0ffff,beige:f5f5dc," +
  "bisque:ffe4c4,black:000000,blanchedalmond:ffebcd,blue:0000ff,blueviolet:8a2be2,brown:a52a2a," +
  "burlywood:deb887,cadetblue:5f9ea0,chartreuse:7fff00,chocolate:d2691e,coral:ff7f50," +
  "cornflowerblue:6495ed,cornsilk:fff8dc,crimson:dc143c,cyan:00ffff,darkblue:00008b,darkcyan:008b8b," +
  "darkgoldenrod:b8860b,darkgray:a9a9a9,darkgreen:006400,darkgrey:a9a9a9,darkkhaki:bdb76b," +
  "darkmagenta:8b008b,darkolivegreen:556b2f,darkorange:ff8c00,darkorchid:9932cc,darkred:8b0000," +
  "darksalmon:e9967a,darkseagreen:8fbc8f,darkslateblue:483d8b,darkslategray:2f4f4f," +
  "darkslategrey:2f4f4f,darkturquoise:00ced1,darkviolet:9400d3,deeppink:ff1493,deepskyblue:00bfff," +
  "dimgray:696969,dimgrey:696969,dodgerblue:1e90ff,firebrick:b22222,floralwhite:fffaf0," +
  "forestgreen:228b22,fuchsia:ff00ff,gainsboro:dcdcdc,ghostwhite:f8f8ff,gold:ffd700," +
  "goldenrod:daa520,gray:808080,green:008000,greenyellow:adff2f,grey:808080,honeydew:f0fff0," +
  "hotpink:ff69b4,indianred:cd5c5c,indigo:4b0082,ivory:fffff0,khaki:f0e68c,lavender:e6e6fa," +
  "lavenderblush:fff0f5,lawngreen:7cfc00,lemonchiffon:fffacd,lightblue:add8e6,lightcoral:f08080," +
  "lightcyan:e0ffff,lightgoldenrodyellow:fafad2,lightgray:d3d3d3,lightgreen:90ee90," +
  "lightgrey:d3d3d3,lightpink:ffb6c1,lightsalmon:ffa07a,lightseagreen:20b2aa,lightskyblue:87cefa," +
  "lightslategray:778899,lightslategrey:778899,lightsteelblue:b0c4de,lightyellow:ffffe0," +
  "lime:00ff00,limegreen:32cd32,linen:faf0e6,magenta:ff00ff,maroon:800000,mediumaquamarine:66cdaa," +
  "mediumblue:0000cd,mediumorchid:ba55d3,mediumpurple:9370db,mediumseagreen:3cb371," +
  "mediumslateblue:7b68ee,mediumspringgreen:00fa9a,mediumturquoise:48d1cc,mediumvioletred:c71585," +
  "midnightblue:191970,mintcream:f5fffa,mistyrose:ffe4e1,moccasin:ffe4b5,navajowhite:ffdead," +
  "navy:000080,oldlace:fdf5e6,olive:808000,olivedrab:6b8e23,orange:ffa500,orangered:ff4500," +
  "orchid:da70d6,palegoldenrod:eee8aa,palegreen:98fb98,paleturquoise:afeeee,palevioletred:db7093," +
  "papayawhip:ffefd5,peachpuff:ffdab9,peru:cd853f,pink:ffc0cb,plum:dda0dd,powderblue:b0e0e6," +
  "purple:800080,rebeccapurple:663399,red:ff0000,rosybrown:bc8f8f,royalblue:4169e1," +
  "saddlebrown:8b4513,salmon:fa8072,sandybrown:f4a460,seagreen:2e8b57,seashell:fff5ee," +
  "sienna:a0522d,silver:c0c0c0,skyblue:87ceeb,slateblue:6a5acd,slategray:708090,slategrey:708090," +
  "snow:fffafa,springgreen:00ff7f,steelblue:4682b4,tan:d2b48c,teal:008080,thistle:d8bfd8," +
  "tomato:ff6347,turquoise:40e0d0,violet:ee82ee,wheat:f5deb3,white:ffffff,whitesmoke:f5f5f5," +
  "yellow:ffff00,yellowgreen:9acd32"
)
  .split(",")
  .reduce<Record<string, string>>((acc, pair) => {
    const [name, hex] = pair.split(":");
    acc[name] = hex;
    return acc;
  }, {});

const NUM = String.raw`[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?`;
const NUMBER = new RegExp(`^${NUM}$`, "i");
const PERCENT = new RegExp(`^(${NUM})%$`, "i");
const ANGLE = new RegExp(`^(${NUM})(deg|grad|rad|turn)?$`, "i");

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** A number, or a percentage mapped so that 100% equals `scale`. */
function component(tok: string, scale: number): number | undefined {
  if (tok === "none") return 0;
  const p = PERCENT.exec(tok);
  if (p) return (Number(p[1]) / 100) * scale;
  return NUMBER.test(tok) ? Number(tok) : undefined;
}

function hue(tok: string): number | undefined {
  if (tok === "none") return 0;
  const m = ANGLE.exec(tok);
  if (!m) return undefined;
  const v = Number(m[1]);
  const unit = (m[2] ?? "deg").toLowerCase();
  const deg = unit === "grad" ? v * 0.9 : unit === "rad" ? (v * 180) / Math.PI : unit === "turn" ? v * 360 : v;
  return ((deg % 360) + 360) % 360;
}

function alpha(tok: string | undefined): number | undefined {
  if (tok === undefined) return 1;
  const v = component(tok, 1);
  return v === undefined ? undefined : clamp(v, 0, 1);
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

function oklabToRgb(L: number, a: number, b: number): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  const gamma = (c: number) => {
    const v = clamp(c, 0, 1);
    return (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055) * 255;
  };
  return [gamma(lin[0]), gamma(lin[1]), gamma(lin[2])];
}

function fromFunction(name: string, body: string): Rgba | undefined {
  const [main, alphaTok, extra] = body.split("/").map((s) => s.trim());
  if (extra !== undefined) return undefined;
  const toks = main.toLowerCase().split(/[\s,]+/).filter(Boolean);
  let a = alphaTok;
  if (alphaTok === undefined && toks.length === 4) a = toks.pop() as string;
  if (toks.length !== 3) return undefined;
  const alp = alpha(a?.toLowerCase());
  if (alp === undefined) return undefined;
  const [x, y, z] = toks;
  let rgb: [number, number, number] | undefined;

  if (name === "rgb" || name === "rgba") {
    const c = [x, y, z].map((t) => component(t, 255));
    if (c.some((v) => v === undefined)) return undefined;
    rgb = c as [number, number, number];
  } else if (name === "hsl" || name === "hsla" || name === "hwb") {
    const h = hue(x);
    const p = component(y, 1);
    const q = component(z, 1);
    if (h === undefined || p === undefined || q === undefined) return undefined;
    if (name === "hwb") {
      const total = p + q;
      const [w, bl] = total >= 1 ? [p / total, q / total] : [p, q];
      const base = hslToRgb(h, 1, 0.5);
      rgb = base.map((v) => (v / 255) * (1 - w - bl) * 255 + w * 255) as [number, number, number];
    } else {
      rgb = hslToRgb(h, clamp(p, 0, 1), clamp(q, 0, 1));
    }
  } else if (name === "oklab") {
    const L = component(x, 1);
    const A = component(y, 0.4);
    const B = component(z, 0.4);
    if (L === undefined || A === undefined || B === undefined) return undefined;
    rgb = oklabToRgb(L, A, B);
  } else if (name === "oklch") {
    const L = component(x, 1);
    const C = component(y, 0.4);
    const h = hue(z);
    if (L === undefined || C === undefined || h === undefined) return undefined;
    const rad = (h * Math.PI) / 180;
    rgb = oklabToRgb(L, C * Math.cos(rad), C * Math.sin(rad));
  }
  if (!rgb) return undefined;
  return { r: clamp(rgb[0], 0, 255), g: clamp(rgb[1], 0, 255), b: clamp(rgb[2], 0, 255), a: alp };
}

/** Parses a single CSS color (hex, named, rgb/hsl/hwb/oklab/oklch); undefined for anything else. */
export function parseColor(input: string): Rgba | undefined {
  const v = input.trim().toLowerCase();
  if (v === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
  if (NAMED[v]) return fromHex(NAMED[v]);
  const hex = /^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/.exec(v);
  if (hex) return fromHex(hex[1]);
  const fn = /^([a-z]+)\(([^()]*)\)$/.exec(v);
  return fn ? fromFunction(fn[1], fn[2]) : undefined;
}

function splitTopLevel(s: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "(") depth++;
    else if (s[i] === ")") depth--;
    else if (s[i] === "," && depth === 0) {
      parts.push(s.slice(from, i));
      from = i + 1;
    }
  }
  parts.push(s.slice(from));
  return parts.map((p) => p.trim());
}

/** Like parseColor, but picks the branch of `light-dark(a, b)` for the given theme. */
export function parseThemedColor(value: string, theme: "light" | "dark"): Rgba | undefined {
  const m = /^light-dark\(([\s\S]*)\)$/i.exec(value.trim());
  if (!m) return parseColor(value);
  const parts = splitTopLevel(m[1]);
  return parts.length === 2 ? parseColor(parts[theme === "dark" ? 1 : 0]) : undefined;
}

function fromHex(h: string): Rgba {
  const full = h.length <= 4 ? [...h].map((c) => c + c).join("") : h;
  const n = (i: number) => parseInt(full.slice(i, i + 2), 16);
  return { r: n(0), g: n(2), b: n(4), a: full.length === 8 ? n(6) / 255 : 1 };
}

const h2 = (n: number) => Math.round(n).toString(16).padStart(2, "0");

export function toHex(c: Rgba): string {
  return `#${h2(c.r)}${h2(c.g)}${h2(c.b)}${c.a < 1 ? h2(c.a * 255) : ""}`;
}

const SIZE = 20;
const CELL = 5;
const swatches = new Map<string, string>();

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf: Buffer): number {
  let c = ~0;
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/**
 * A small PNG data URI of the color over a checkerboard, so transparency is visible.
 * PNG rather than SVG because markdown hovers reliably render PNG data images.
 */
export function swatchDataUri(c: Rgba): string {
  const key = `${c.r},${c.g},${c.b},${c.a}`;
  const cached = swatches.get(key);
  if (cached) return cached;

  const stride = SIZE * 3 + 1;
  const raw = Buffer.alloc(stride * SIZE);
  for (let y = 0; y < SIZE; y++) {
    raw[y * stride] = 0;
    for (let x = 0; x < SIZE; x++) {
      const border = x === 0 || y === 0 || x === SIZE - 1 || y === SIZE - 1;
      const checker = (Math.floor(x / CELL) + Math.floor(y / CELL)) % 2 ? 204 : 255;
      const px = [c.r, c.g, c.b].map((v) => (border ? 128 : Math.round(v * c.a + checker * (1 - c.a))));
      raw.set(px, y * stride + 1 + x * 3);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(SIZE, 0);
  ihdr.writeUInt32BE(SIZE, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  const uri = `data:image/png;base64,${png.toString("base64")}`;
  swatches.set(key, uri);
  return uri;
}

export const swatchMarkdown = (c: Rgba): string => `![${toHex(c)}](${swatchDataUri(c)})`;

export interface ColorMatch {
  value: string;
  start: number;
  end: number;
}

const COLOR_PROPERTY = /color|background|border|outline|fill|stroke|shadow|caret|accent|decoration|column-rule|^--/i;
const DECLARATION = /^\s*(-{0,2}[a-z][\w-]*)\s*:/i;
const COLOR_TOKEN = new RegExp(
  String.raw`#[\da-f]{3,8}(?![\w-])|(?<![\w-])(?:rgba?|hsla?|hwb|oklab|oklch)\([^()]*\)|(?<![\w-])[a-z]+(?![\w(-])`,
  "gi",
);

/** Finds the color literal under `column` within a declaration value on one line. */
export function findColorAt(line: string, column: number): ColorMatch | undefined {
  const decl = DECLARATION.exec(line);
  if (!decl) return undefined;
  const valueStart = decl[0].length;
  const allowNames = COLOR_PROPERTY.test(decl[1]);
  for (const m of line.slice(valueStart).matchAll(COLOR_TOKEN)) {
    const start = valueStart + m.index;
    const end = start + m[0].length;
    if (column < start || column > end) continue;
    const isWord = /^[a-z]+$/i.test(m[0]);
    if (isWord && !allowNames) return undefined;
    return parseColor(m[0]) ? { value: m[0], start, end } : undefined;
  }
  return undefined;
}

/** Colors VS Code's built-in CSS support already decorates and picks. */
export function isBuiltinHandled(value: string): boolean {
  return /^(#|rgba?\(|hsla?\(|hwb\()/i.test(value) || /^[a-z]+$/i.test(value);
}
