const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

// ---- Minimal in-memory stand-in for the `vscode` API used by VariableIndex ----
const files = new Map(); // fsPath -> text (the "disk")
const openDocs = []; // fake open editor buffers
let config = [];
let findFilesCalls = 0;
const emitters = { change: [], close: [], config: [] };
const watchers = [];

class Uri {
  constructor(fsPath) {
    this.fsPath = fsPath;
  }
  static file(p) {
    return new Uri(p);
  }
  toString() {
    return "file://" + this.fsPath;
  }
}
const event = (list) => (cb) => {
  list.push(cb);
  return { dispose() {} };
};
const vscodeStub = {
  Uri,
  RelativePattern: class {
    constructor(base, pattern) {
      this.base = base;
      this.pattern = pattern;
    }
  },
  workspace: {
    workspaceFolders: [{ uri: Uri.file("/ws") }],
    get textDocuments() {
      return openDocs;
    },
    getConfiguration: () => ({ get: () => config }),
    findFiles: async (glob) => {
      findFilesCalls++;
      if (!/css/.test(glob)) return []; // source scan finds nothing
      return [...files.keys()]
        .filter((p) => p.startsWith("/ws/") && /\.(css|scss|less|pcss)$/.test(p))
        .filter((p) => !/node_modules|\/dist\//.test(p))
        .map(Uri.file);
    },
    fs: {
      readFile: async (uri) => {
        if (!files.has(uri.fsPath)) throw new Error("ENOENT");
        return Buffer.from(files.get(uri.fsPath));
      },
    },
    createFileSystemWatcher: (pattern) => {
      const w = { pattern, change: [], create: [], del: [], dispose() {} };
      w.onDidChange = event(w.change);
      w.onDidCreate = event(w.create);
      w.onDidDelete = event(w.del);
      watchers.push(w);
      return w;
    },
    onDidChangeTextDocument: event(emitters.change),
    onDidCloseTextDocument: event(emitters.close),
    onDidChangeConfiguration: event(emitters.config),
  },
};
const origLoad = Module._load;
Module._load = function (request, ...rest) {
  return request === "vscode" ? vscodeStub : origLoad.call(this, request, ...rest);
};
const { VariableIndex } = require("../out/variableIndex");

const log = { appendLine() {} };
const doc = (p, text) => ({ uri: Uri.file(p), getText: () => text });
const names = (idx) => [...idx.names()].map(([n]) => n).sort();
const tick = (ms) => new Promise((r) => setTimeout(r, ms));

function reset() {
  files.clear();
  openDocs.length = 0;
  config = [];
  findFilesCalls = 0;
  Object.values(emitters).forEach((l) => (l.length = 0));
  watchers.length = 0;
}

test("builds from workspace files, excluding node_modules/dist", async () => {
  reset();
  files.set("/ws/a.css", ":root{--a:1}");
  files.set("/ws/b.scss", ":root{--b:#{$x}; --c:2}");
  files.set("/ws/node_modules/p/x.css", ":root{--nm:1}");
  files.set("/ws/dist/y.css", ":root{--d:1}");
  const idx = new VariableIndex(log);
  await idx.whenReady();
  assert.deepEqual(names(idx), ["--a", "--b", "--c"]);
  idx.dispose();
});

test("watcher events for excluded folders are ignored, unless already indexed", async () => {
  reset();
  files.set("/ws/a.css", ":root{--a:1}");
  const idx = new VariableIndex(log);
  await idx.whenReady();
  const w = watchers[0];
  files.set("/ws/dist/z.css", ":root{--z:1}");
  await Promise.all(w.create.map((cb) => cb(Uri.file("/ws/dist/z.css"))));
  assert.deepEqual(names(idx), ["--a"]);
  files.set("/ws/c.css", ":root{--c:1}");
  await Promise.all(w.create.map((cb) => cb(Uri.file("/ws/c.css"))));
  assert.deepEqual(names(idx), ["--a", "--c"]);
  w.del.forEach((cb) => cb(Uri.file("/ws/c.css")));
  assert.deepEqual(names(idx), ["--a"]);
  idx.dispose();
});

test("edits are debounced, and discarded edits revert to disk on close", async () => {
  reset();
  files.set("/ws/a.css", ":root{--a:1}");
  const idx = new VariableIndex(log);
  await idx.whenReady();

  const edited = doc("/ws/a.css", ":root{--a:1; --typed:2}");
  openDocs.push(edited);
  emitters.change.forEach((cb) => cb({ document: edited }));
  assert.deepEqual(names(idx), ["--a"], "not applied synchronously");
  await tick(300);
  assert.deepEqual(names(idx), ["--a", "--typed"]);

  // Close without saving: disk content wins again.
  openDocs.length = 0;
  emitters.close.forEach((cb) => cb(edited));
  await tick(20);
  assert.deepEqual(names(idx), ["--a"]);
  idx.dispose();
});

test("a pending debounced edit is dropped when the document closes", async () => {
  reset();
  files.set("/ws/a.css", ":root{--a:1}");
  const idx = new VariableIndex(log);
  await idx.whenReady();
  const edited = doc("/ws/a.css", ":root{--ghost:1}");
  emitters.change.forEach((cb) => cb({ document: edited }));
  emitters.close.forEach((cb) => cb(edited));
  await tick(300);
  assert.deepEqual(names(idx), ["--a"]);
  idx.dispose();
});

test("changes to unindexed documents are ignored", async () => {
  reset();
  files.set("/ws/a.css", ":root{--a:1}");
  const idx = new VariableIndex(log);
  await idx.whenReady();
  const other = doc("/elsewhere/x.css", ":root{--x:1}");
  emitters.change.forEach((cb) => cb({ document: other }));
  await tick(250);
  assert.deepEqual(names(idx), ["--a"]);
  idx.dispose();
});

test("configuration change rebuilds, picks up variableFiles, and watches them", async () => {
  reset();
  files.set("/ws/a.css", ":root{--a:1}");
  files.set("/ext/tokens.css", ":root{--tok:1}");
  const idx = new VariableIndex(log);
  await idx.whenReady();
  assert.deepEqual(names(idx), ["--a"]);

  config = ["/ext/tokens.css"];
  emitters.config.forEach((cb) => cb({ affectsConfiguration: () => true }));
  await idx.whenReady();
  assert.deepEqual(names(idx), ["--a", "--tok"]);

  const extraWatcher = watchers.find((w) => w.pattern.pattern === "tokens.css");
  assert.ok(extraWatcher, "extra stylesheet outside the workspace is watched");
  files.set("/ext/tokens.css", ":root{--tok2:1}");
  await Promise.all(extraWatcher.change.map((cb) => cb()));
  assert.deepEqual(names(idx), ["--a", "--tok2"]);
  idx.dispose();
});

test("overlapping config changes build sequentially", async () => {
  reset();
  files.set("/ws/a.css", ":root{--a:1}");
  const idx = new VariableIndex(log);
  await idx.whenReady();
  const before = findFilesCalls;
  emitters.config.forEach((cb) => cb({ affectsConfiguration: () => true }));
  emitters.config.forEach((cb) => cb({ affectsConfiguration: () => true }));
  await idx.whenReady();
  assert.deepEqual(names(idx), ["--a"]);
  assert.ok(findFilesCalls > before);
  idx.dispose();
});

test("pcss files are indexed, and scss treats // as a comment while pcss does not", async () => {
  reset();
  files.set("/ws/p.pcss", ":root{ --p:1 }");
  files.set("/ws/s.scss", ":root{ // --hidden:1;\n--s:2 }");
  files.set("/ws/c.css", ":root{ // --plain:1;\n--c:2 }");
  const idx = new VariableIndex(log);
  await idx.whenReady();
  // In plain CSS (and pcss) `// --plain: 1;` is part of the next declaration's
  // text, so `--plain` is never a standalone declaration; in scss it's a comment.
  assert.deepEqual(names(idx), ["--c", "--p", "--s"]);
  idx.dispose();
});

test("unreadable files are skipped, missing files removed on change", async () => {
  reset();
  files.set("/ws/a.css", ":root{--a:1}");
  const idx = new VariableIndex(log);
  await idx.whenReady();
  files.delete("/ws/a.css");
  await Promise.all(watchers[0].change.map((cb) => cb(Uri.file("/ws/a.css"))));
  assert.deepEqual(names(idx), []);
  idx.dispose();
});
