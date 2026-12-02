const STYLE_FILE = /\.module\.(css|scss|sass|less)$/i;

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

export interface ClassAccess {
  identifier: string;
  name: string;
  /** Column range of the class name within the line. */
  start: number;
  end: number;
}

const DOT_ACCESS = /(?<![\w$.])([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)/g;
const BRACKET_ACCESS = /(?<![\w$.])([A-Za-z_$][\w$]*)\[\s*(['"])([^'"\n]*)\2/g;

/** Finds the `styles.foo` / `styles['foo']` access under the given column. */
export function findAccessAt(
  line: string,
  column: number,
  identifiers: ReadonlySet<string>,
): ClassAccess | undefined {
  for (const m of line.matchAll(DOT_ACCESS)) {
    if (!identifiers.has(m[1])) continue;
    const start = m.index + m[0].length - m[2].length;
    const end = start + m[2].length;
    if (column >= start && column <= end) {
      return { identifier: m[1], name: m[2], start, end };
    }
  }
  for (const m of line.matchAll(BRACKET_ACCESS)) {
    if (!identifiers.has(m[1])) continue;
    const start = m.index + m[0].length - m[2].length - m[3].length;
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
  const dot = /(?<![\w$.])([A-Za-z_$][\w$]*)(\.[\w$]*)$/.exec(linePrefix);
  if (dot && identifiers.has(dot[1])) {
    return {
      identifier: dot[1],
      kind: "dot",
      start: linePrefix.length - dot[2].length,
    };
  }
  const bracket = /(?<![\w$.])([A-Za-z_$][\w$]*)\[\s*(['"])([^'"\n]*)$/.exec(
    linePrefix,
  );
  if (bracket && identifiers.has(bracket[1])) {
    return {
      identifier: bracket[1],
      kind: "bracket",
      start: linePrefix.length - bracket[3].length,
    };
  }
  return undefined;
}
