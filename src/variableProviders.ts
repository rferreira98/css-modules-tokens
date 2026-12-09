import * as path from "node:path";
import * as vscode from "vscode";
import { offsetToPosition } from "./cssParser";
import {
  findVarCompletionContext,
  findVariableAt,
  isSwatchColor,
  pickForTheme,
  resolveValue,
  Theme,
} from "./cssVariables";
import { IndexedVariable, VariableIndex } from "./variableIndex";

const STYLE_LANGUAGES = new Set(["css", "scss", "sass", "less", "postcss"]);
const STYLE_FILE = /\.(css|scss|sass|less|pcss)$/i;
const MAX_HOVER_ROWS = 8;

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

const cell = (s: string) =>
  s ? "`" + s.replace(/\|/g, "\\|").replace(/`/g, "'") + "`" : "";

function hoverMarkdown(index: VariableIndex, name: string, decls: IndexedVariable[]) {
  const lookup = (n: string) => index.get(n);
  const md = new vscode.MarkdownString(`**${name}**\n\n`);
  md.appendMarkdown("| Theme | Value | Resolved | Where |\n|---|---|---|---|\n");
  for (const d of decls.slice(0, MAX_HOVER_ROWS)) {
    const resolved = resolveValue(d.value, d.theme === "dark" ? "dark" : "light", lookup);
    const where = d.context.at(-1) ?? "";
    const line = offsetToPosition(d.text, d.offset).line + 1;
    md.appendMarkdown(
      `| ${d.theme} | ${cell(d.value)} | ${resolved === d.value ? "" : cell(resolved)} ` +
        `| ${cell(where)} ${path.basename(d.uri.fsPath)}:${line} |\n`,
    );
  }
  if (decls.length > MAX_HOVER_ROWS) {
    md.appendMarkdown(`\n_…and ${decls.length - MAX_HOVER_ROWS} more declarations_`);
  }
  return md;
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

  const hover: vscode.HoverProvider = {
    async provideHover(doc, position) {
      const hit = findVariableAt(doc.lineAt(position.line).text, position.character);
      if (!hit) return undefined;
      await index.whenReady();
      const decls = index.get(hit.name);
      if (!decls) return undefined;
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
