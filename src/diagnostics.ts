import * as vscode from "vscode";
import { findDeclaredNames, findVarReferences, isIgnoredVariable } from "./cssVariables";
import { isStyleDocument } from "./variableProviders";
import { hasLineComments, isExcludedPath, VariableIndex } from "./variableIndex";

const DEBOUNCE_MS = 300;
const CONFIG = "cssModulesTokens";

/** Warns on `var(--x)` without a fallback when no indexed stylesheet defines `--x`. */
export function registerUndefinedVariableDiagnostics(index: VariableIndex): vscode.Disposable {
  const collection = vscode.languages.createDiagnosticCollection(CONFIG);
  const timers = new Map<string, NodeJS.Timeout>();

  async function refresh(doc: vscode.TextDocument): Promise<void> {
    const config = vscode.workspace.getConfiguration(CONFIG);
    if (
      !config.get<boolean>("warnOnUndefinedVariables", true) ||
      !isStyleDocument(doc) ||
      isExcludedPath(doc.uri.fsPath)
    ) {
      collection.delete(doc.uri);
      return;
    }
    await index.whenReady();

    const text = doc.getText();
    const lineComments = hasLineComments(doc.uri.fsPath);
    const declared = findDeclaredNames(text, lineComments);
    const ignored = config.get<string[]>("ignoreVariables", []);
    const diagnostics: vscode.Diagnostic[] = [];
    for (const ref of findVarReferences(text, lineComments)) {
      if (
        ref.hasFallback ||
        declared.has(ref.name) ||
        index.get(ref.name) ||
        isIgnoredVariable(ref.name, ignored)
      ) {
        continue;
      }
      const diagnostic = new vscode.Diagnostic(
        new vscode.Range(doc.positionAt(ref.offset), doc.positionAt(ref.offset + ref.name.length)),
        `${ref.name} isn't defined in any indexed stylesheet and has no fallback.`,
        vscode.DiagnosticSeverity.Warning,
      );
      diagnostic.source = "CSS Modules & Tokens";
      diagnostic.code = "undefined-variable";
      diagnostics.push(diagnostic);
    }
    collection.set(doc.uri, diagnostics);
  }

  function schedule(doc: vscode.TextDocument): void {
    const key = doc.uri.toString();
    clearTimeout(timers.get(key));
    timers.set(
      key,
      setTimeout(() => {
        timers.delete(key);
        refresh(doc);
      }, DEBOUNCE_MS),
    );
  }

  const scheduleAll = () => vscode.workspace.textDocuments.forEach(schedule);
  scheduleAll();

  const subscriptions = [
    collection,
    vscode.workspace.onDidOpenTextDocument(schedule),
    vscode.workspace.onDidChangeTextDocument((e) => schedule(e.document)),
    vscode.workspace.onDidCloseTextDocument((doc) => {
      const key = doc.uri.toString();
      clearTimeout(timers.get(key));
      timers.delete(key);
      collection.delete(doc.uri);
    }),
    index.onDidChange(scheduleAll),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (
        e.affectsConfiguration(`${CONFIG}.warnOnUndefinedVariables`) ||
        e.affectsConfiguration(`${CONFIG}.ignoreVariables`)
      ) {
        scheduleAll();
      }
    }),
  ];

  return {
    dispose: () => {
      timers.forEach(clearTimeout);
      timers.clear();
      subscriptions.forEach((d) => d.dispose());
    },
  };
}
