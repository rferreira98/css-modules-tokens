import { createRequire } from "node:module";
import * as path from "node:path";
import * as vscode from "vscode";
import { parseVariables, VariableDeclaration } from "./cssVariables";

export interface IndexedVariable extends VariableDeclaration {
  uri: vscode.Uri;
  text: string;
}

const STYLE_GLOB = "**/*.{css,scss,less,pcss}";
const SOURCE_GLOB = "**/*.{ts,tsx,js,jsx,mjs,cjs}";
const EXCLUDE = "**/{node_modules,dist,build,out,.git}/**";
// Mirrors EXCLUDE so file-watcher events skip the same folders as the initial scan.
const EXCLUDED_PATH = /[\\/](?:node_modules|dist|build|out|\.git)[\\/]/;

/** Dependency and generated files: indexed for their variables, but not checked. */
export const isExcludedPath = (fsPath: string) => EXCLUDED_PATH.test(fsPath);
// Side-effect imports of package stylesheets, e.g. `import '@backstage/ui/css/styles.css'`.
const PACKAGE_CSS_IMPORT =
  /(?:import\s*|require\(\s*)['"]([^'".][^'"]*\.(?:css|scss|less))['"]/g;
const EDIT_DEBOUNCE_MS = 150;

/** `//` comments exist in Sass/Less only. */
export const hasLineComments = (fsPath: string) => /\.(?:scss|sass|less)$/i.test(fsPath);

export class VariableIndex implements vscode.Disposable {
  private byFile = new Map<string, IndexedVariable[]>();
  private byName = new Map<string, IndexedVariable[]>();
  private readonly disposables: vscode.Disposable[] = [];
  private readonly extraWatchers: vscode.Disposable[] = [];
  private readonly pendingEdits = new Map<string, NodeJS.Timeout>();
  private ready: Promise<void> | undefined;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly log: vscode.OutputChannel) {
    const watcher = vscode.workspace.createFileSystemWatcher(STYLE_GLOB);
    const accept = (uri: vscode.Uri) =>
      this.byFile.has(uri.toString()) || !isExcludedPath(uri.fsPath);
    watcher.onDidChange((uri) => accept(uri) && this.indexFile(uri));
    watcher.onDidCreate((uri) => accept(uri) && this.indexFile(uri));
    watcher.onDidDelete((uri) => this.remove(uri));
    this.disposables.push(
      watcher,
      vscode.workspace.onDidChangeTextDocument((e) => {
        const key = e.document.uri.toString();
        if (!this.byFile.has(key)) return;
        // Re-parsing and rebuilding the name map on every keystroke is costly.
        clearTimeout(this.pendingEdits.get(key));
        this.pendingEdits.set(
          key,
          setTimeout(() => {
            this.pendingEdits.delete(key);
            this.set(e.document.uri, e.document.getText());
          }, EDIT_DEBOUNCE_MS),
        );
      }),
      // Unsaved edits are discarded when a buffer closes; fall back to disk.
      vscode.workspace.onDidCloseTextDocument((doc) => {
        const key = doc.uri.toString();
        clearTimeout(this.pendingEdits.get(key));
        this.pendingEdits.delete(key);
        if (this.byFile.has(key)) this.indexFile(doc.uri);
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration("cssModulesTokens.variableFiles")) this.rebuild();
      }),
    );
  }

  whenReady(): Promise<void> {
    this.ready ??= this.build().catch((err) => {
      this.log.appendLine(`index failed: ${err}`);
    });
    return this.ready;
  }

  /** Rebuilds after the current build (if any) finishes, so builds never overlap. */
  private rebuild(): void {
    const previous = this.ready ?? Promise.resolve();
    this.ready = previous.then(() =>
      this.build().catch((err) => {
        this.log.appendLine(`index failed: ${err}`);
      }),
    );
  }

  /** Fires after the set of known variables may have changed. */
  onDidChange(listener: () => void): vscode.Disposable {
    this.listeners.add(listener);
    return { dispose: () => this.listeners.delete(listener) };
  }

  get(name: string): IndexedVariable[] | undefined {
    return this.byName.get(name);
  }

  names(): IterableIterator<[string, IndexedVariable[]]> {
    return this.byName.entries();
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
    this.extraWatchers.forEach((d) => d.dispose());
    this.pendingEdits.forEach((t) => clearTimeout(t));
    this.pendingEdits.clear();
    this.listeners.clear();
  }

  private async build(): Promise<void> {
    const started = Date.now();
    const styles = await vscode.workspace.findFiles(STYLE_GLOB, EXCLUDE);
    const packages = await this.findPackageStylesheets();
    const extra = this.configuredFiles();
    const all = new Map<string, vscode.Uri>();
    for (const uri of [...styles, ...packages, ...extra]) all.set(uri.toString(), uri);

    // Build into a fresh map and swap, so providers never see a half-empty index.
    const next = new Map<string, IndexedVariable[]>();
    await Promise.all(
      [...all.values()].map(async (uri) => {
        const decls = await this.read(uri);
        if (decls) next.set(uri.toString(), decls);
      }),
    );
    this.byFile = next;
    this.rebuildNames();
    this.watchOutsideWorkspace([...packages, ...extra]);
    this.log.appendLine(
      `indexed ${this.byName.size} variables from ${all.size} files ` +
        `(${packages.length} package stylesheets) in ${Date.now() - started}ms`,
    );
  }

  /** Package and configured stylesheets often live outside the workspace watcher's reach. */
  private watchOutsideWorkspace(uris: vscode.Uri[]): void {
    this.extraWatchers.splice(0).forEach((d) => d.dispose());
    for (const uri of uris) {
      const w = vscode.workspace.createFileSystemWatcher(
        new vscode.RelativePattern(
          vscode.Uri.file(path.dirname(uri.fsPath)),
          path.basename(uri.fsPath),
        ),
      );
      w.onDidChange(() => this.indexFile(uri));
      w.onDidCreate(() => this.indexFile(uri));
      w.onDidDelete(() => this.remove(uri));
      this.extraWatchers.push(w);
    }
  }

  private async findPackageStylesheets(): Promise<vscode.Uri[]> {
    const sources = await vscode.workspace.findFiles(SOURCE_GLOB, EXCLUDE, 20000);
    const found = new Map<string, vscode.Uri>();
    await Promise.all(
      sources.map(async (uri) => {
        let text: string;
        try {
          text = Buffer.from(await vscode.workspace.fs.readFile(uri)).toString("utf8");
        } catch {
          return;
        }
        if (!/\.(css|scss|less)['"]/.test(text)) return;
        for (const m of text.matchAll(PACKAGE_CSS_IMPORT)) {
          try {
            const resolved = createRequire(uri.fsPath).resolve(m[1]);
            found.set(resolved, vscode.Uri.file(resolved));
          } catch {
            // Aliases and missing dependencies don't resolve; skip them.
          }
        }
      }),
    );
    return [...found.values()];
  }

  private configuredFiles(): vscode.Uri[] {
    const files = vscode.workspace
      .getConfiguration("cssModulesTokens")
      .get<string[]>("variableFiles", []);
    const folders = vscode.workspace.workspaceFolders ?? [];
    return folders.flatMap((f) =>
      files.map((p) =>
        vscode.Uri.file(path.isAbsolute(p) ? p : path.join(f.uri.fsPath, p)),
      ),
    );
  }

  /** Parses a file, preferring the editor buffer; undefined if unreadable. */
  private async read(uri: vscode.Uri): Promise<IndexedVariable[] | undefined> {
    const open = vscode.workspace.textDocuments.find(
      (d) => d.uri.toString() === uri.toString(),
    );
    try {
      const text = open
        ? open.getText()
        : Buffer.from(await vscode.workspace.fs.readFile(uri)).toString("utf8");
      return parseVariables(text, hasLineComments(uri.fsPath)).map((d) => ({
        ...d,
        uri,
        text,
      }));
    } catch {
      return undefined;
    }
  }

  private async indexFile(uri: vscode.Uri): Promise<void> {
    const decls = await this.read(uri);
    if (decls) {
      this.byFile.set(uri.toString(), decls);
      this.rebuildNames();
    } else {
      this.remove(uri);
    }
  }

  private set(uri: vscode.Uri, text: string): void {
    this.byFile.set(
      uri.toString(),
      parseVariables(text, hasLineComments(uri.fsPath)).map((d) => ({
        ...d,
        uri,
        text,
      })),
    );
    this.rebuildNames();
  }

  private remove(uri: vscode.Uri): void {
    if (this.byFile.delete(uri.toString())) this.rebuildNames();
  }

  private rebuildNames(): void {
    const next = new Map<string, IndexedVariable[]>();
    for (const decls of this.byFile.values()) {
      for (const d of decls) {
        const list = next.get(d.name);
        if (list) list.push(d);
        else next.set(d.name, [d]);
      }
    }
    this.byName = next;
    this.listeners.forEach((listener) => listener());
  }
}
