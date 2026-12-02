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
const COMMENTS_AND_LINE = /\/\*[\s\S]*?\*\/|(?<!:)\/\/[^\n]*/g;
const STRINGS = /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|url\([^)]*\)/g;

const blankOut = (text: string, re: RegExp) =>
  text.replace(re, (m) => m.replace(/[^\n]/g, " "));

const squash = (s: string) => s.trim().replace(/\s+/g, " ");

function themeOf(context: string[]): Theme {
  const joined = context.join(" ");
  if (/dark/i.test(joined)) return "dark";
  if (/light/i.test(joined)) return "light";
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
  const structural = blankOut(readable, STRINGS);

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

const VAR_REF = /var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*))?\)/g;

/**
 * Resolves `var(--x)` references inside `value` for the given theme, falling
 * back to light/default declarations when the theme doesn't override them.
 */
export function resolveValue(
  value: string,
  theme: Theme,
  lookup: (name: string) => VariableDeclaration[] | undefined,
  depth = 0,
): string {
  if (depth > 10) return value;
  return value.replace(VAR_REF, (whole, name: string, fallback?: string) => {
    const decl = pickForTheme(lookup(name), theme);
    if (decl) return resolveValue(decl.value, theme, lookup, depth + 1);
    return fallback ? resolveValue(fallback, theme, lookup, depth + 1) : whole;
  });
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
