import * as path from "node:path";
import * as vscode from "vscode";
import {
  findColorAt,
  isBuiltinHandled,
  parseColor,
  parseThemedColor,
  Rgba,
  swatchMarkdown,
  toHex,
} from "./color";
import { offsetToPosition } from "./cssParser";
import {
  findDeclaredNames,
  findVarCompletionContext,
  findVariableAt,
  isIgnoredVariable,
  isSwatchColor,
  pickForTheme,
  resolveValue,
  Theme,
} from "./cssVariables";
import { hasLineComments, IndexedVariable, isExcludedPath, VariableIndex } from "./variableIndex";

const STYLE_LANGUAGES = new Set(["css", "scss", "sass", "less", "postcss"]);
const STYLE_FILE = /\.(css|scss|sass|less|pcss)$/i;
const BUILTIN_COLOR_LANGUAGES = new Set(["css", "scss", "less"]);

export const isStyleDocument = (doc: vscode.TextDocument) =>
  STYLE_LANGUAGES.has(doc.languageId) || STYLE_FILE.test(doc.uri.fsPath);

function location(d: IndexedVariable): vscode.Location {
  const p = offsetToPosition(d.text, d.offset);
  return new vscode.Location(
    d.uri,
    new vscode.Range(p.line, p.character, p.line, p.character + d.name.length),
  );
}

interface ThemeValues {
  light?: string;
  dark?: string;
}

function themeValues(index: VariableIndex, decls: IndexedVariable[]): ThemeValues {
  const lookup = (n: string) => index.get(n);
  const resolve = (theme: Theme) => {
    const d = pickForTheme(decls, theme);
    return d && resolveValue(d.value, theme, lookup);
  };
  const values: ThemeValues = { light: resolve("light") };
  if (decls.some((d) => d.theme === "dark")) values.dark = resolve("dark");
  return values;
}

const MAX_HOVER_LINES = 6;

function hoverMarkdown(index: VariableIndex, name: string, decls: IndexedVariable[]) {
  const lookup = (n: string) => index.get(n);
  const lines = new Set<string>();
  const add = (theme: string, value: Rgba | string) => {
    const text =
      typeof value === "string"
        ? `\`${value}\``
        : `${swatchMarkdown(value)} \`${toHex(value)}\``;
    lines.add(theme === "default" ? text : `${text} · ${theme}`);
  };
  for (const d of decls) {
    const resolved = resolveValue(d.value, d.theme === "dark" ? "dark" : "light", lookup);
    if (/^light-dark\(/i.test(resolved)) {
      for (const t of ["light", "dark"] as const) {
        const c = parseThemedColor(resolved, t);
        if (c) add(t, c);
      }
    } else {
      add(d.theme, parseColor(resolved) ?? resolved);
    }
  }
  const shown = [...lines].slice(0, MAX_HOVER_LINES);
  return new vscode.MarkdownString(`**${name}**\n\n${shown.join("  \n")}`);
}

export function registerVariableProviders(
  index: VariableIndex,
  selector: vscode.DocumentSelector,
): vscode.Disposable[] {
  const completion: vscode.CompletionItemProvider = {
    async provideCompletionItems(doc, position) {
      const prefix = doc.lineAt(position.line).text.slice(0, position.character);
      const ctx = findVarCompletionContext(prefix);
      if (!ctx) return undefined;
      // Outside stylesheets only complete inside `var(`, to avoid noise in JS.
      const isStyle = STYLE_LANGUAGES.has(doc.languageId) || STYLE_FILE.test(doc.uri.fsPath);
      if (ctx.wrap && !isStyle) return undefined;
      await index.whenReady();

      const range = new vscode.Range(position.line, ctx.start, position.line, position.character);
      const items: vscode.CompletionItem[] = [];
      for (const [name, decls] of index.names()) {
        const { light, dark } = themeValues(index, decls);
        const description = dark !== undefined && dark !== light ? `${light} · ${dark}` : light;
        const color = light !== undefined && isSwatchColor(light);
        const item = new vscode.CompletionItem(
          { label: name, description },
          color ? vscode.CompletionItemKind.Color : vscode.CompletionItemKind.Variable,
        );
        item.range = range;
        item.filterText = name;
        item.insertText = ctx.wrap ? `var(${name})` : name;
        item.detail =
          (dark !== undefined ? `light: ${light ?? ""}  ·  dark: ${dark}` : (light ?? "")) +
          `  —  ${path.basename(decls[0].uri.fsPath)}`;
        // A plain color string as documentation makes VS Code render a swatch.
        item.documentation = color ? light : hoverMarkdown(index, name, decls);
        items.push(item);
      }
      return items;
    },
  };

  function colorHover(doc: vscode.TextDocument, line: string, position: vscode.Position) {
    if (!isStyleDocument(doc)) return undefined;
    const hit = findColorAt(line, position.character);
    if (!hit) return undefined;
    // The built-in CSS support already shows these; a second hover would duplicate it.
    if (BUILTIN_COLOR_LANGUAGES.has(doc.languageId) && isBuiltinHandled(hit.value)) {
      return undefined;
    }
    const color = parseColor(hit.value);
    if (!color) return undefined;
    const md = new vscode.MarkdownString(
      `${swatchMarkdown(color)} \`${toHex(color)}\``,
    );
    return new vscode.Hover(
      md,
      new vscode.Range(position.line, hit.start, position.line, hit.end),
    );
  }

  function undefinedHover(
    doc: vscode.TextDocument,
    line: string,
    lineNumber: number,
    hit: { name: string; start: number; end: number },
  ) {
    // Only `var(--x)` references; declarations and style-prop keys in TSX are left alone.
    if (!/var\(\s*$/.test(line.slice(0, hit.start))) return undefined;
    if (isExcludedPath(doc.uri.fsPath)) return undefined;
    const ignored = vscode.workspace
      .getConfiguration("cssModulesTokens")
      .get<string[]>("ignoreVariables", []);
    if (isIgnoredVariable(hit.name, ignored)) return undefined;
    if (
      isStyleDocument(doc) &&
      findDeclaredNames(doc.getText(), hasLineComments(doc.uri.fsPath)).has(hit.name)
    ) {
      return undefined;
    }
    const usesFallback = /^\s*,/.test(line.slice(hit.end));
    const md = new vscode.MarkdownString(
      `**${hit.name}** isn't defined in any indexed stylesheet.` +
        (usesFallback ? " The fallback value is used." : "") +
        "\n\nCheck the name, or add the file to `cssModulesTokens.variableFiles`.",
    );
    return new vscode.Hover(
      md,
      new vscode.Range(lineNumber, hit.start, lineNumber, hit.end),
    );
  }

  const hover: vscode.HoverProvider = {
    async provideHover(doc, position) {
      const line = doc.lineAt(position.line).text;
      const hit = findVariableAt(line, position.character);
      if (!hit) return colorHover(doc, line, position);
      await index.whenReady();
      const decls = index.get(hit.name);
      if (!decls) return undefinedHover(doc, line, position.line, hit);
      return new vscode.Hover(
        hoverMarkdown(index, hit.name, decls),
        new vscode.Range(position.line, hit.start, position.line, hit.end),
      );
    },
  };

  const definition: vscode.DefinitionProvider = {
    async provideDefinition(doc, position) {
      const hit = findVariableAt(doc.lineAt(position.line).text, position.character);
      if (!hit) return undefined;
      await index.whenReady();
      return index.get(hit.name)?.map(location);
    },
  };

  return [
    vscode.languages.registerCompletionItemProvider(selector, completion, "-", "("),
    vscode.languages.registerHoverProvider(selector, hover),
    vscode.languages.registerDefinitionProvider(selector, definition),
  ];
}
