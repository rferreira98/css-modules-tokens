// Allows a trailing query such as `?inline` (Vite) after the extension.
const STYLE_FILE = /\.module\.(css|scss|sass|less)(\?[^'"]*)?$/i;

/** Maps local identifier -> import specifier for every CSS module import. */
export function findStyleImports(text: string): Map<string, string> {
  const imports = new Map<string, string>();
  const patterns = [
    /import\s+(?:\*\s+as\s+)?([A-Za-z_$][\w$]*)\s*(?:,\s*\{[^}]*\})?\s*from\s*['"]([^'"]+)['"]/g,
    /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*require\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const re of patterns) {
    for (const m of text.matchAll(re)) {
      if (STYLE_FILE.test(m[2])) {
        imports.set(m[1], m[2]);
      }
    }
  }
  return imports;
}

/** Drops a `?query` / `#hash` suffix from an import specifier. */
export function stripQuery(specifier: string): string {
  return specifier.replace(/[?#].*$/, "");
}

export interface ClassAccess {
  identifier: string;
  name: string;
  /** Column range of the class name within the line. */
  start: number;
  end: number;
}

const escapeRe = (s: string) => s.replace(/[$]/g, "\\$&");

/**
 * Builds an alternation of the known identifiers. The lookbehind only rejects
 * a preceding identifier character, so member chains such as `this.styles.foo`
 * or `props.styles['foo']` are recognised.
 */
function identifierPattern(identifiers: ReadonlySet<string>): string | undefined {
  if (identifiers.size === 0) return undefined;
  return `(?<![\\w$])(${[...identifiers].map(escapeRe).join("|")})`;
}

/** Finds the `styles.foo` / `styles['foo']` access under the given column. */
export function findAccessAt(
  line: string,
  column: number,
  identifiers: ReadonlySet<string>,
): ClassAccess | undefined {
  const id = identifierPattern(identifiers);
  if (!id) return undefined;
  const dotAccess = new RegExp(`${id}\\??\\.([A-Za-z_$][\\w$]*)`, "g");
  const bracketAccess = new RegExp(`${id}\\??\\[\\s*(['"])([^'"\\n]*)\\2`, "g");
  for (const m of line.matchAll(dotAccess)) {
    const start = m.index + m[0].length - m[2].length;
    const end = start + m[2].length;
    if (column >= start && column <= end) {
      return { identifier: m[1], name: m[2], start, end };
    }
  }
  for (const m of line.matchAll(bracketAccess)) {
    const start = m.index + m[0].length - m[3].length - 1;
    const end = start + m[3].length;
    if (column >= start && column <= end) {
      return { identifier: m[1], name: m[3], start, end };
    }
  }
  return undefined;
}

export interface CompletionContext {
  identifier: string;
  kind: "dot" | "bracket";
  /** Column where the replaced text starts (the `.` for dot, the name for bracket). */
  start: number;
}

/** Detects `styles.<cursor>` or `styles['<cursor>` in the text before the cursor. */
export function findCompletionContext(
  linePrefix: string,
  identifiers: ReadonlySet<string>,
): CompletionContext | undefined {
  const id = identifierPattern(identifiers);
  if (!id) return undefined;
  const dot = new RegExp(`${id}\\??(\\.[\\w$]*)$`).exec(linePrefix);
  if (dot) {
    return {
      identifier: dot[1],
      kind: "dot",
      start: linePrefix.length - dot[2].length,
    };
  }
  const bracket = new RegExp(`${id}\\??\\[\\s*(['"])([^'"\\n]*)$`).exec(linePrefix);
  if (bracket) {
    return {
      identifier: bracket[1],
      kind: "bracket",
      start: linePrefix.length - bracket[3].length,
    };
  }
  return undefined;
}
