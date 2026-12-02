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
const CLASS_NAME =
  /\.(-?(?:[_a-zA-Z\u00A0-\uFFFF]|\\[\s\S])(?:[\w\u00A0-\uFFFF-]|\\[\s\S])*)/g;

function unescapeCss(raw: string): string {
  return raw.replace(/\\(?:([0-9a-fA-F]{1,6})\s?|([\s\S]))/g, (_, hex, ch) =>
    hex ? String.fromCodePoint(Number.parseInt(hex, 16)) : ch,
  );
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
