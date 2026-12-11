export type Theme = "light" | "dark" | "default";

export interface VariableDeclaration {
  name: string;
  /** Raw declared value, whitespace collapsed. */
  value: string;
  /** Offset of the `--name` in the source. */
  offset: number;
  theme: Theme;
  /** Enclosing selectors / at-rules (minus `@layer`), outermost first. */
  context: string[];
}

const COMMENTS = /\/\*[\s\S]*?\*\//g;
const STRINGS = /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|url\([^)]*\)/g;
// Strings and url(...) are matched first so a `//` inside them (e.g. `url(//cdn/a.png)`)
// is not mistaken for a line comment; they are left untouched when blanking.
const COMMENTS_AND_LINE =
  /\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|url\([^)]*\)|(?<!:)\/\/[^\n]*/g;

const blankOut = (text: string, re: RegExp) =>
  text.replace(re, (m) =>
    re === COMMENTS_AND_LINE && !/^(?:\/\*|\/\/)/.test(m) ? m : m.replace(/[^\n]/g, " "),
  );

const squash = (s: string) => s.trim().replace(/\s+/g, " ");

// Interpolations (`#{$x}` in Sass, `@{x}` in Less) must not affect block structure.
const INTERPOLATION = /[#@]\{[^{}]*\}/g;

// Matches `dark` as a whole word-part: `.dark`, `.theme-dark`, `[data-theme='dark']`,
// `.darkMode`, but not `.darkroom`.
const DARK = /(?<![A-Za-z\d])[Dd]ark(?![a-z\d])|(?<=[a-z\d])Dark(?![a-z\d])|\bDARK\b/;
const LIGHT = /(?<![A-Za-z\d])[Ll]ight(?![a-z\d])|(?<=[a-z\d])Light(?![a-z\d])|\bLIGHT\b/;

function themeOf(context: string[]): Theme {
  const joined = context.join(" ");
  if (DARK.test(joined)) return "dark";
  if (LIGHT.test(joined)) return "light";
  return "default";
}

/**
 * Collects `--custom-property` declarations with the selector context they
 * appear in, so values can be grouped by light/dark theme.
 */
export function parseVariables(
  text: string,
  lineComments = false,
): VariableDeclaration[] {
  // Selectors are read from `readable` (strings intact, e.g. `[data-theme='dark']`);
  // structure is read from `structural` so `{ } ;` inside strings are ignored.
  const readable = blankOut(text, lineComments ? COMMENTS_AND_LINE : COMMENTS);
  const structural = blankOut(blankOut(readable, STRINGS), INTERPOLATION);

  const result: VariableDeclaration[] = [];
  const stack: string[] = [];
  let segStart = 0;

  for (let i = 0; i < structural.length; i++) {
    const ch = structural[i];
    if (ch === "{") {
      stack.push(squash(readable.slice(segStart, i)));
      segStart = i + 1;
    } else if (ch === ";" || ch === "}") {
      const seg = structural.slice(segStart, i);
      const m = /^(\s*)(--[\w-]+)\s*:/.exec(seg);
      if (m && stack.length > 0) {
        const context = stack.filter((s) => !/^@layer\b/i.test(s));
        result.push({
          name: m[2],
          value: squash(readable.slice(segStart + m[0].length, i)),
          offset: segStart + m[1].length,
          theme: themeOf(context),
          context,
        });
      }
      if (ch === "}") stack.pop();
      segStart = i + 1;
    }
  }
  return result;
}

export interface VarReference {
  name: string;
  /** Offset of the `--name` inside `var(`. */
  offset: number;
  hasFallback: boolean;
}

/** Every `var(--name` in a stylesheet, ignoring comments and strings. */
export function findVarReferences(text: string, lineComments = false): VarReference[] {
  const clean = blankOut(
    blankOut(text, lineComments ? COMMENTS_AND_LINE : COMMENTS),
    STRINGS,
  );
  const refs: VarReference[] = [];
  for (const m of clean.matchAll(/var\(\s*(--[\w-]+)\s*([,)])/g)) {
    refs.push({
      name: m[1],
      offset: m.index + m[0].indexOf(m[1]),
      hasFallback: m[2] === ",",
    });
  }
  return refs;
}

/** Names a stylesheet defines itself, through declarations or `@property`. */
export function findDeclaredNames(text: string, lineComments = false): Set<string> {
  const names = new Set(parseVariables(text, lineComments).map((d) => d.name));
  const clean = blankOut(text, lineComments ? COMMENTS_AND_LINE : COMMENTS);
  for (const m of clean.matchAll(/@property\s+(--[\w-]+)/g)) names.add(m[1]);
  return names;
}

/** True when `name` equals a pattern, or starts with a pattern ending in `*`. */
export function isIgnoredVariable(name: string, patterns: readonly string[]): boolean {
  return patterns.some((p) =>
    p.endsWith("*") ? name.startsWith(p.slice(0, -1)) : name === p,
  );
}

const VAR_START = /var\(\s*(--[\w-]+)\s*(?=[,)])/g;

/**
 * Resolves `var(--x)` references inside `value` for the given theme, falling
 * back to light/default declarations when the theme doesn't override them.
 * Fallbacks may contain nested parentheses, e.g. `var(--x, rgb(0, 0, 0))`.
 */
export function resolveValue(
  value: string,
  theme: Theme,
  lookup: (name: string) => VariableDeclaration[] | undefined,
  depth = 0,
): string {
  if (depth > 10) return value;
  let out = "";
  let pos = 0;
  VAR_START.lastIndex = 0;
  for (let m = VAR_START.exec(value); m; m = VAR_START.exec(value)) {
    const afterName = m.index + m[0].length;
    // Find the matching close paren of `var(`.
    let level = 1;
    let end = afterName;
    let comma = -1;
    for (; end < value.length && level > 0; end++) {
      const ch = value[end];
      if (ch === "(") level++;
      else if (ch === ")") level--;
      else if (ch === "," && level === 1 && comma === -1) comma = end;
    }
    if (level !== 0) break; // Unbalanced; leave the rest untouched.
    const whole = value.slice(m.index, end);
    const fallback = comma === -1 ? "" : value.slice(comma + 1, end - 1).trim();
    const decl = pickForTheme(lookup(m[1]), theme);
    let replacement = whole;
    if (decl) replacement = resolveValue(decl.value, theme, lookup, depth + 1);
    else if (fallback) replacement = resolveValue(fallback, theme, lookup, depth + 1);
    out += value.slice(pos, m.index) + replacement;
    pos = end;
    VAR_START.lastIndex = end;
  }
  return out + value.slice(pos);
}

export function pickForTheme(
  decls: VariableDeclaration[] | undefined,
  theme: Theme,
): VariableDeclaration | undefined {
  if (!decls?.length) return undefined;
  const order: Theme[] =
    theme === "dark" ? ["dark", "light", "default"] : [theme, "light", "default"];
  for (const t of order) {
    const hit = decls.find((d) => d.theme === t);
    if (hit) return hit;
  }
  return decls[0];
}

export interface VarCompletionContext {
  /** Column where the partial `--name` starts. */
  start: number;
  /** True when the cursor is not inside `var(`, so `var(...)` must be inserted. */
  wrap: boolean;
}

/** Detects `var(--par|` or a bare `--par|` in a property value. */
export function findVarCompletionContext(
  linePrefix: string,
): VarCompletionContext | undefined {
  const inVar = /var\(\s*(-{0,2}[\w-]*)$/.exec(linePrefix);
  if (inVar) return { start: linePrefix.length - inVar[1].length, wrap: false };
  const bare = /:[^;{}]*?(?<![\w-])(--[\w-]*)$/.exec(linePrefix);
  if (bare) return { start: linePrefix.length - bare[1].length, wrap: true };
  // Empty slot in a declaration value, e.g. `gap: |` or `border: 1px solid |`.
  if (/^\s*[a-z][\w-]*\s*:(?:\s*|\s[^;{}]*\s)$/i.test(linePrefix)) {
    return { start: linePrefix.length, wrap: true };
  }
  return undefined;
}

/** Returns the `--name` token under the cursor column, if any. */
export function findVariableAt(
  line: string,
  column: number,
): { name: string; start: number; end: number } | undefined {
  for (const m of line.matchAll(/--[\w-]+/g)) {
    const start = m.index;
    const end = start + m[0].length;
    if (column >= start && column <= end) return { name: m[0], start, end };
  }
  return undefined;
}

/** Hex/rgb/hsl colors in the format VS Code renders as completion swatches. */
export function isSwatchColor(value: string): boolean {
  return /^(#[\da-f]{3}|#[\da-f]{6}|(rgb|hsl)a?\([^()]*\))$/i.test(value);
}
