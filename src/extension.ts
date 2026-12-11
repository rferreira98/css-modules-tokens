import * as path from "node:path";
import * as vscode from "vscode";
import { offsetToPosition, parseClasses, ClassDefinition } from "./cssParser";
import {
  findAccessAt,
  findCompletionContext,
  findStyleImports,
  stripQuery,
} from "./sourceParser";
import { registerUndefinedVariableDiagnostics } from "./diagnostics";
import { VariableIndex } from "./variableIndex";
import { registerVariableProviders } from "./variableProviders";

const SELECTOR: vscode.DocumentFilter[] = [
  { language: "javascript" },
  { language: "javascriptreact" },
  { language: "typescript" },
  { language: "typescriptreact" },
];

// Match by extension too: the PostCSS extension reassigns `.css` to `postcss`.
const STYLE_SELECTOR: vscode.DocumentFilter[] = [
  { language: "css" },
  { language: "scss" },
  { language: "less" },
  { language: "postcss" },
  { pattern: "**/*.{css,scss,sass,less,pcss}" },
];

interface StyleFile {
  uri: vscode.Uri;
  text: string;
  classes: ClassDefinition[];
}

async function loadStyleFile(
  doc: vscode.TextDocument,
  specifier: string,
): Promise<StyleFile | undefined> {
  if (!specifier.startsWith(".")) return undefined;
  const uri = vscode.Uri.file(
    path.resolve(path.dirname(doc.uri.fsPath), stripQuery(specifier)),
  );
  try {
    // Prefer the editor buffer so unsaved edits are reflected.
    const open = vscode.workspace.textDocuments.find(
      (d) => d.uri.toString() === uri.toString(),
    );
    const text = open
      ? open.getText()
      : Buffer.from(await vscode.workspace.fs.readFile(uri)).toString("utf8");
    const preprocessor = !uri.fsPath.toLowerCase().endsWith(".css");
    return { uri, text, classes: parseClasses(text, preprocessor) };
  } catch {
    return undefined;
  }
}

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

let log: vscode.OutputChannel;

export function activate(context: vscode.ExtensionContext): void {
  log = vscode.window.createOutputChannel("CSS Modules & Tokens");
  log.appendLine(`activated v${context.extension.packageJSON.version}`);

  const variables = new VariableIndex(log);
  // Warm the index in the background; whenReady() never rejects.
  variables.whenReady();
  context.subscriptions.push(
    log,
    variables,
    registerUndefinedVariableDiagnostics(variables),
    ...registerVariableProviders(variables, [...STYLE_SELECTOR, ...SELECTOR]),
  );
  const definitions: vscode.DefinitionProvider = {
    async provideDefinition(doc, position) {
      const imports = findStyleImports(doc.getText());
      if (imports.size === 0) return undefined;
      const line = doc.lineAt(position.line).text;
      const access = findAccessAt(
        line,
        position.character,
        new Set(imports.keys()),
      );
      if (!access) return undefined;
      const file = await loadStyleFile(doc, imports.get(access.identifier)!);
      const target = file?.classes.find((c) => c.name === access.name);
      if (!file || !target) return undefined;

      const start = offsetToPosition(file.text, target.offset);
      const range = new vscode.Range(
        start.line,
        start.character,
        start.line,
        start.character + target.length,
      );
      const link: vscode.LocationLink = {
        originSelectionRange: new vscode.Range(
          position.line,
          access.start,
          position.line,
          access.end,
        ),
        targetUri: file.uri,
        targetRange: range,
        targetSelectionRange: range,
      };
      return [link];
    },
  };

  const completions: vscode.CompletionItemProvider = {
    async provideCompletionItems(doc, position) {
      const imports = findStyleImports(doc.getText());
      if (imports.size === 0) return undefined;
      const prefix = doc.lineAt(position.line).text.slice(0, position.character);
      const ctx = findCompletionContext(prefix, new Set(imports.keys()));
      if (!ctx) return undefined;
      const file = await loadStyleFile(doc, imports.get(ctx.identifier)!);
      if (!file) return undefined;

      // For dot access, replace only the partial word after the `.`; the
      // wider range including the `.` is used only for bracket rewrites.
      const wordStart = ctx.kind === "dot" ? ctx.start + 1 : ctx.start;
      const wordRange = new vscode.Range(
        position.line,
        wordStart,
        position.line,
        position.character,
      );
      const dotRange = new vscode.Range(
        position.line,
        ctx.start,
        position.line,
        position.character,
      );
      const fileName = path.basename(file.uri.fsPath);
      log.appendLine(
        `completion: ${ctx.identifier} -> ${file.uri.fsPath} (${file.classes.length} classes)`,
      );
      const seen = new Set<string>();
      const items: vscode.CompletionItem[] = [];
      for (const { name } of file.classes) {
        if (seen.has(name)) continue;
        seen.add(name);
        const item = new vscode.CompletionItem(
          name,
          vscode.CompletionItemKind.Class,
        );
        item.detail = fileName;
        if (ctx.kind === "dot" && !IDENTIFIER.test(name)) {
          // Names that aren't valid JS identifiers need bracket notation.
          item.range = dotRange;
          item.filterText = `.${name}`;
          item.insertText = `['${name}']`;
        } else {
          item.range = wordRange;
          item.insertText = name;
        }
        item.sortText = `0_${name}`;
        items.push(item);
      }
      return items;
    },
  };

  context.subscriptions.push(
    vscode.languages.registerDefinitionProvider(SELECTOR, definitions),
    vscode.languages.registerCompletionItemProvider(
      SELECTOR,
      completions,
      ".",
      "'",
      '"',
      "[",
    ),
  );
}

export function deactivate(): void {}
