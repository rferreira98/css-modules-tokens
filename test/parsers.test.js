const test = require("node:test");
const assert = require("node:assert/strict");
const { parseClasses, offsetToPosition } = require("../out/cssParser");
const {
  parseVariables,
  resolveValue,
  pickForTheme,
  findVarCompletionContext,
  findVariableAt,
  isSwatchColor,
} = require("../out/cssVariables");
const {
  findStyleImports,
  findAccessAt,
  findCompletionContext,
  stripQuery,
} = require("../out/sourceParser");

const names = (cs) => cs.map((c) => c.name);

test("parseClasses: basics, escapes, offsets", () => {
  const css = ".a {}\n.b-c, .d_e {}\n.xs\\:p {}\n.p-0\\.5 {}";
  assert.deepEqual(names(parseClasses(css)), ["a", "b-c", "d_e", "xs:p", "p-0.5"]);
  const [a] = parseClasses(css);
  assert.equal(css.slice(a.offset, a.offset + a.length), "a");
  assert.deepEqual(offsetToPosition(css, parseClasses(css)[1].offset), { line: 1, character: 1 });
});

test("parseClasses: ignores comments, strings, url()", () => {
  const css = '/* .x */ .a { background: url(a.png); content: ".y"; }\n';
  assert.deepEqual(names(parseClasses(css)), ["a"]);
  assert.deepEqual(names(parseClasses("// .z\n.a{}", false)).includes("z"), true);
  assert.deepEqual(names(parseClasses("// .z\n.a{}", true)), ["a"]);
});

test("parseClasses: Sass module calls are not classes", () => {
  const scss = "@use 'sass:math';\n.a { width: math.div(1, 2); b: map.get($m, k); }\n.btn.primary {}\nbutton.big {}";
  assert.deepEqual(names(parseClasses(scss, true)), ["a", "btn", "primary", "big"]);
});

test("parseClasses: Less mixin definitions are kept", () => {
  assert.deepEqual(names(parseClasses(".mixin(@a) { color: @a }\n.b { .mixin(1); }", true)), ["mixin", "b", "mixin"]);
});

test("parseClasses: out-of-range hex escapes become U+FFFD instead of throwing", () => {
  assert.deepEqual(names(parseClasses(".\\110000 {}")), ["\uFFFD"]);
  assert.deepEqual(names(parseClasses(".a\\31 b {}")), ["a1b"]);
  assert.deepEqual(names(parseClasses(".\\31 0\\% {}")), ["10%"]);
  const css = ".a\\31 b {}";
  const [c] = parseClasses(css);
  assert.equal(css.slice(c.offset, c.offset + c.length), "a\\31 b");
});

test("parseVariables: contexts and themes", () => {
  const css = `:root { --a: 1; }
[data-theme='dark'] { --a: 2; }
.theme-light { --a: 3 }
@media (prefers-color-scheme: dark) { :root { --b: x } }`;
  const v = parseVariables(css);
  assert.deepEqual(v.map((d) => [d.name, d.value, d.theme]), [
    ["--a", "1", "default"],
    ["--a", "2", "dark"],
    ["--a", "3", "light"],
    ["--b", "x", "dark"],
  ]);
  for (const d of v) assert.equal(css.slice(d.offset, d.offset + d.name.length), d.name);
});

test("parseVariables: theme is not inferred from substrings", () => {
  const themes = parseVariables(".highlight{--a:1}.darkroom{--b:1}.lightbox{--c:1}.darkMode{--d:1}.is-dark{--e:1}")
    .map((d) => d.theme);
  assert.deepEqual(themes, ["default", "default", "default", "dark", "dark"]);
});

test("parseVariables: Sass/Less interpolation does not drop declarations", () => {
  const scss = ":root { --a: #{$x}; --b: red; }\n.k-#{$n} { --c: 1 }";
  assert.deepEqual(parseVariables(scss, true).map((d) => d.name), ["--a", "--b", "--c"]);
  assert.equal(parseVariables(scss, true)[0].value, "#{$x}");
  assert.deepEqual(parseVariables(".a-@{n} { --d: 1 }", true).map((d) => d.name), ["--d"]);
});

test("parseVariables: strings, comments, no trailing semicolon, top-level ignored", () => {
  const css = `--top: 1;
:root { /* --c: 1; */ --u: url(a;b.png); --s: "a;}b"; --last: 9 }`;
  const v = parseVariables(css);
  assert.deepEqual(v.map((d) => d.name), ["--u", "--s", "--last"]);
  assert.equal(v[2].value, "9");
});

test("parseVariables: line comments only for preprocessors, URLs survive", () => {
  const src = ":root { // --x: 1;\n --y: url(//cdn/a.png); }";
  assert.deepEqual(parseVariables(src, true).map((d) => d.name), ["--y"]);
});

const decl = (name, value, theme = "default") => ({ name, value, theme, offset: 0, context: [] });
const table = (...ds) => (n) => {
  const l = ds.filter((d) => d.name === n);
  return l.length ? l : undefined;
};

test("resolveValue: nested vars, themes, fallbacks", () => {
  const lookup = table(
    decl("--c", "blue"),
    decl("--bg", "white", "light"),
    decl("--bg", "black", "dark"),
    decl("--alias", "var(--bg)"),
  );
  assert.equal(resolveValue("var(--c)", "light", lookup), "blue");
  assert.equal(resolveValue("var(--alias)", "dark", lookup), "black");
  assert.equal(resolveValue("var(--alias)", "light", lookup), "white");
  assert.equal(resolveValue("var(--nope)", "light", lookup), "var(--nope)");
  assert.equal(resolveValue("var(--nope, red)", "light", lookup), "red");
  assert.equal(resolveValue("var(--nope, var(--c))", "light", lookup), "blue");
});

test("resolveValue: fallbacks containing parentheses and commas", () => {
  const lookup = table(decl("--c", "blue"));
  assert.equal(resolveValue("var(--z, rgb(0, 0, 0))", "light", lookup), "rgb(0, 0, 0)");
  assert.equal(resolveValue("var(--z, var(--y, calc(1px + 2px)))", "light", lookup), "calc(1px + 2px)");
  assert.equal(resolveValue("1px solid var(--c) var(--z, red)", "light", lookup), "1px solid blue red");
  assert.equal(resolveValue("var(--c, rgb(1,2,3))", "light", lookup), "blue");
});

test("resolveValue: cycles and unbalanced input terminate", () => {
  const lookup = table(decl("--a", "var(--b)"), decl("--b", "var(--a)"));
  assert.equal(typeof resolveValue("var(--a)", "light", lookup), "string");
  assert.equal(resolveValue("var(--a", "light", lookup), "var(--a");
  assert.equal(resolveValue("var(--z, rgb(1", "light", lookup), "var(--z, rgb(1");
});

test("pickForTheme", () => {
  assert.equal(pickForTheme(undefined, "light"), undefined);
  const ds = [decl("--a", "d", "dark"), decl("--a", "l", "light")];
  assert.equal(pickForTheme(ds, "dark").value, "d");
  assert.equal(pickForTheme(ds, "light").value, "l");
  assert.equal(pickForTheme([decl("--a", "x", "dark")], "light").value, "x");
});

test("findVarCompletionContext", () => {
  assert.deepEqual(findVarCompletionContext("  color: var(--pr"), { start: 13, wrap: false });
  assert.deepEqual(findVarCompletionContext("  color: --pr"), { start: 9, wrap: true });
  assert.deepEqual(findVarCompletionContext("  gap: "), { start: 7, wrap: true });
  assert.equal(findVarCompletionContext(".a:hover"), undefined);
  assert.equal(findVarCompletionContext("  color: red"), undefined);
});

test("findVariableAt, isSwatchColor", () => {
  assert.deepEqual(findVariableAt("a: var(--foo-bar);", 9), { name: "--foo-bar", start: 7, end: 16 });
  assert.equal(findVariableAt("a: var(--foo-bar);", 1), undefined);
  assert.equal(isSwatchColor("#fff"), true);
  assert.equal(isSwatchColor("rgba(0,0,0,.5)"), true);
  assert.equal(isSwatchColor("red"), false);
});

test("findStyleImports", () => {
  const src = `import styles from './a.module.css';
import * as s2 from "../b.module.scss";
import q from './c.module.css?inline';
import plain from './d.css';
import type T from './e.module.css';
const r = require('./f.module.less');`;
  const m = findStyleImports(src);
  assert.deepEqual([...m.keys()].sort(), ["q", "r", "s2", "styles"]);
  assert.equal(stripQuery(m.get("q")), "./c.module.css");
});

const ids = new Set(["styles", "$s"]);

test("findAccessAt: dot, bracket, optional chaining, member chains", () => {
  const line = "<div className={styles.btn} x={props.styles?.card} y={styles['a-b']} z={$s.q}>";
  const at = (needle, off = 1) => findAccessAt(line, line.indexOf(needle) + off, ids);
  assert.equal(at("btn").name, "btn");
  assert.equal(at("card").name, "card");
  assert.equal(at("a-b").name, "a-b");
  assert.equal(at("q}").name, "q");
  assert.equal(at("div"), undefined);
  assert.equal(at("styles.btn", 0), undefined); // on the identifier, not the class
  const hit = at("a-b");
  assert.equal(line.slice(hit.start, hit.end), "a-b");
});

test("findAccessAt: lookalike identifiers are rejected", () => {
  assert.equal(findAccessAt("mystyles.btn", 10, ids), undefined);
  assert.equal(findAccessAt("styles2.btn", 9, ids), undefined);
  assert.equal(findAccessAt("styles.btn", 8, new Set()), undefined);
});

test("findCompletionContext", () => {
  assert.deepEqual(findCompletionContext("x = styles.", ids), { identifier: "styles", kind: "dot", start: 10 });
  assert.deepEqual(findCompletionContext("x = styles.bu", ids), { identifier: "styles", kind: "dot", start: 10 });
  assert.deepEqual(findCompletionContext("this.styles.", ids), { identifier: "styles", kind: "dot", start: 11 });
  assert.deepEqual(findCompletionContext("styles?.", ids), { identifier: "styles", kind: "dot", start: 7 });
  assert.deepEqual(findCompletionContext("styles['bu", ids), { identifier: "styles", kind: "bracket", start: 8 });
  assert.deepEqual(findCompletionContext("$s.", ids), { identifier: "$s", kind: "dot", start: 2 });
  assert.equal(findCompletionContext("other.", ids), undefined);
  assert.equal(findCompletionContext("mystyles.", ids), undefined);
});
