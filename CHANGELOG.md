# Changelog

## 0.3.1

- Stylesheets under `node_modules`, `dist`, `build` and `out` are no longer checked for undefined variables, so opening a library stylesheet such as `@backstage/ui` no longer shows warnings for the runtime variables its components set (`--p`, `--gap`, `--width`, and so on).

## 0.3.0

- Warns on `var(--x)` references without a fallback that no indexed stylesheet or `@property` rule defines, so typos and renamed tokens are caught as you type.
- Hovering an undefined `var(--x)` says so, instead of showing nothing.
- New settings: `cssModulesTokens.warnOnUndefinedVariables` and `cssModulesTokens.ignoreVariables`.
- Changing those settings no longer re-scans the workspace.

## 0.2.0

- Hover shows the actual color. A variable lists its resolved value per theme as a color square and hex (including `light-dark()`), and color literals in stylesheets (hex, `rgb`, `hsl`, `hwb`, `oklab`, `oklch`, named) show the same. The variable hover is a compact list instead of a table.

## 0.1.1

Bug fixes and test coverage.

- Class names: hex escapes (`\31 `) and invalid code points are decoded per the CSS spec, and Sass module calls such as `math.div(...)` are no longer reported as classes.
- Class access is recognised on member chains and optional chaining (`this.styles.foo`, `props.styles?.['foo']`), and on imports with a query suffix such as `./a.module.css?inline`.
- CSS variables: `var()` fallbacks containing parentheses (`var(--x, rgb(0, 0, 0))`) resolve correctly, and `//` inside `url(...)` or strings is no longer treated as a comment.
- `dark` / `light` theme detection matches whole words, so `.darkroom` no longer counts as dark. Sass `#{}` and Less `@{}` interpolations no longer break block parsing.
- Variable index: `.pcss` files are indexed, edits are debounced, closing an unsaved buffer falls back to the file on disk, stylesheets outside the workspace (package or configured files) are watched for changes, and a settings change rebuilds without exposing a half-empty index.
- CI runs the test suite.

## 0.1.0

Initial release.

- Go to definition and autocomplete for CSS Modules classes in JS/TS/JSX/TSX, including nested and escaped selectors.
- CSS variable autocomplete, hover and go to definition with light/dark theme values.
- Variables are indexed from workspace stylesheets and from package stylesheets imported in source files.
- Works when `.css` files are in PostCSS language mode.
