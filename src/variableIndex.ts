import { createRequire } from "node:module";
import * as path from "node:path";
import * as vscode from "vscode";
import { parseVariables, VariableDeclaration } from "./cssVariables";

export interface IndexedVariable extends VariableDeclaration {
  uri: vscode.Uri;
  text: string;
}

const STYLE_GLOB = "**/*.{css,scss,less}";
const SOURCE_GLOB = "**/*.{ts,tsx,js,jsx,mjs,cjs}";
const EXCLUDE = "**/{node_modules,dist,build,out,.git}/**";
// Side-effect imports of package stylesheets, e.g. `import '@backstage/ui/css/styles.css'`.
const PACKAGE_CSS_IMPORT =
  /(?:import\s*|require\(\s*)['"]([^'".][^'"]*\.(?:css|scss|less))['"]/g;

export class VariableIndex implements vscode.Disposable {
  private readonly byFile = new Map<string, IndexedVariable[]>();
  private byName = new Map<string, IndexedVariable[]>();
  private readonly disposables: vscode.Disposable[] = [];
  private ready: Promise<void> | undefined;

  constructor(private readonly log: vscode.OutputChannel) {
    const watcher = vscode.workspace.createFileSystemWatcher(STYLE_GLOB);
    watcher.onDidChange((uri) => this.indexFile(uri));
    watcher.onDidCreate((uri) => this.indexFile(uri));
    watcher.onDidDelete((uri) => this.remove(uri));
    this.disposables.push(
      watcher,
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (this.byFile.has(e.document.uri.toString())) {
          this.set(e.document.uri, e.document.getText());
        }
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration("cssModulesTokens")) this.ready = undefined;
      }),
    );
  }

  whenReady(): Promise<void> {
    this.ready ??= this.build().catch((err) => {
      this.log.appendLine(`index failed: ${err}`);
    });
    return this.ready;
  }

  get(name: string): IndexedVariable[] | undefined {
    return this.byName.get(name);
  }

  names(): IterableIterator<[string, IndexedVariable[]]> {
    return this.byName.entries();
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }

  private async build(): Promise<void> {
    const started = Date.now();
    this.byFile.clear();
    const styles = await vscode.workspace.findFiles(STYLE_GLOB, EXCLUDE);
    const packages = await this.findPackageStylesheets();
    const extra = this.configuredFiles();
    const all = new Map<string, vscode.Uri>();
    for (const uri of [...styles, ...packages, ...extra]) all.set(uri.toString(), uri);

    await Promise.all([...all.values()].map((uri) => this.indexFile(uri, false)));
    this.rebuildNames();
    this.log.appendLine(
      `indexed ${this.byName.size} variables from ${all.size} files ` +
        `(${packages.length} package stylesheets) in ${Date.now() - started}ms`,
    );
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

  private async indexFile(uri: vscode.Uri, rebuild = true): Promise<void> {
    const open = vscode.workspace.textDocuments.find(
      (d) => d.uri.toString() === uri.toString(),
    );
    try {
      const text = open
        ? open.getText()
        : Buffer.from(await vscode.workspace.fs.readFile(uri)).toString("utf8");
      this.set(uri, text, rebuild);
    } catch {
      this.remove(uri);
    }
  }

  private set(uri: vscode.Uri, text: string, rebuild = true): void {
    const lineComments = !uri.fsPath.toLowerCase().endsWith(".css");
    this.byFile.set(
      uri.toString(),
      parseVariables(text, lineComments).map((d) => ({ ...d, uri, text })),
    );
    if (rebuild) this.rebuildNames();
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
  }
}
