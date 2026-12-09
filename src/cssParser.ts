export interface ClassDefinition {
  name: string;
  /** Offset of the class name in the source (without the leading dot). */
  offset: number;
  /** Length of the raw (still escaped) name in the source. */
  length: number;
}

// Comments, strings and url(...) are blanked out so their contents are never
// mistaken for selectors (e.g. `url(a.png)`). Offsets are preserved.
const BLOCK_COMMENT = /\/\*[\s\S]*?\*\//.source;
const DOUBLE_QUOTED = /"(?:\\.|[^"\\\n])*"/.source;
const SINGLE_QUOTED = /'(?:\\.|[^'\\\n])*'/.source;
const URL_CALL = /url\([^)]*\)/.source;
const LINE_COMMENT = /\/\/[^\n]*/.source;
const BASE_PARTS = [BLOCK_COMMENT, DOUBLE_QUOTED, SINGLE_QUOTED, URL_CALL];
const BLANKABLE = new RegExp(BASE_PARTS.join("|"), "g");
const BLANKABLE_WITH_LINE_COMMENTS = new RegExp(
  [...BASE_PARTS, LINE_COMMENT].join("|"),
  "g",
);
// Supports CSS escapes such as `.xs\:p` or `.p-0\.5`.
// A hex escape (`\31 `) may be terminated by a single whitespace character.
const CLASS_NAME =
  /\.(-?(?:[_a-zA-Z\u00A0-\uFFFF]|\\(?:[0-9a-fA-F]{1,6}[ \t\n]?|[\s\S]))(?:[\w\u00A0-\uFFFF-]|\\(?:[0-9a-fA-F]{1,6}[ \t\n]?|[\s\S]))*)/g;

function unescapeCss(raw: string): string {
  return raw.replace(/\\(?:([0-9a-fA-F]{1,6})\s?|([\s\S]))/g, (_, hex, ch) => {
    if (!hex) return ch;
    const cp = Number.parseInt(hex, 16);
    // Per the CSS spec, zero, surrogates and out-of-range values become U+FFFD.
    return cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)
      ? "\uFFFD"
      : String.fromCodePoint(cp);
  });
}

function blank(text: string, lineComments: boolean): string {
  const re = lineComments ? BLANKABLE_WITH_LINE_COMMENTS : BLANKABLE;
  return text.replace(re, (m) => m.replace(/[^\n]/g, " "));
}

/**
 * Returns every class selector in a CSS/SCSS/Sass/Less source, in source order.
 * `//` line comments are only recognised for preprocessor files.
 */
export function parseClasses(
  text: string,
  lineComments = false,
): ClassDefinition[] {
  const clean = blank(text, lineComments);
  const result: ClassDefinition[] = [];
  for (const m of clean.matchAll(CLASS_NAME)) {
    // Sass module calls such as `math.div(...)` / `map.get(...)` are not classes.
    // A real class directly followed by `(` only occurs for Less mixins, which
    // are not preceded by an identifier character.
    if (
      lineComments &&
      m.index > 0 &&
      /[\w-]/.test(clean[m.index - 1]) &&
      /^\s*\(/.test(clean.slice(m.index + m[0].length))
    ) {
      continue;
    }
    result.push({
      name: unescapeCss(m[1]),
      offset: m.index + 1,
      length: m[1].length,
    });
  }
  return result;
}

export function offsetToPosition(
  text: string,
  offset: number,
): { line: number; character: number } {
  let line = 0;
  let last = -1;
  for (let i = text.indexOf("\n"); i !== -1 && i < offset; i = text.indexOf("\n", i + 1)) {
    line++;
    last = i;
  }
  return { line, character: offset - last - 1 };
}
