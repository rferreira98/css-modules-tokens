# CSS Modules & Tokens

IntelliSense for CSS Modules classes and CSS custom properties (design tokens) in Kiro and VS Code, including the light and dark value of every token.

## Features

### CSS Modules classes (JS/TS/JSX/TSX)

- **Go to definition:** Cmd+click (Ctrl+click) `styles.foo` or `styles['foo']` to jump to `.foo` in the imported style file.
- **Autocomplete** after `styles.` or `styles['`. Names that aren't valid identifiers, such as `my-btn` or `xs:p-0.5`, are inserted as `styles['my-btn']`.
- Handles nested selectors (`.card { .title {} &.active {} }`) and escaped names (`.xs\:p-0\.5`). Comments, strings and `url(...)` are ignored.

### CSS variables (CSS/SCSS/Less, including PostCSS-mode `.css`)

- **Autocomplete** inside `var(`, after a bare `--`, or in an empty value (`gap: |`). Outside `var(` the suggestion is inserted as `var(--name)`.
- Each suggestion shows its **light and dark values**, for example `#000000 · #ffffff`, with nested `var()` references resolved.
- **Hover** a `--variable` for its resolved value per theme: a color square and the hex for colors, the plain value otherwise. Identical values are shown once.
- **Go to definition** on `--variable` jumps to all of its declarations.
- **Color swatches:** a color square and its hex, for each light and dark value (including `light-dark(a, b)`), with `var()` references resolved. Hovering a color literal (hex, `rgb()`, `hsl()`, `hwb()`, `oklab()`, `oklch()`, named colors) shows the same. Transparency is drawn over a checkerboard. VS Code's own color hover is left alone in plain CSS/SCSS/Less, so only `oklab`/`oklch` are added there, and everything in PostCSS mode.
- Hover and go to definition also work on `'var(--x)'` strings in JS/TS.
- **Undefined variable warnings:** a `var(--x)` with no fallback is underlined when no indexed stylesheet and no `@property` rule defines `--x`, so typos and renamed design tokens show up as you type. Hovering an unknown `var(--x)` explains it. Files under `node_modules`, `dist`, `build` and `out` are never checked, since you can't fix them. Variables set at runtime, such as through inline styles, can be silenced with `cssModulesTokens.ignoreVariables`.

### Where variables come from

- Every `.css`, `.scss` and `.less` file in the workspace, excluding `node_modules`, `dist`, `build` and `out`.
- Package stylesheets imported from your source files, resolved through `node_modules`, for example `import '@backstage/ui/css/styles.css'`.
- Any extra files listed in the `cssModulesTokens.variableFiles` setting.

A declaration counts as `dark` or `light` when its enclosing selector or at-rule mentions that word, for example `[data-theme-mode='dark']`, `.dark`, or `@media (prefers-color-scheme: dark)`. Everything else is `default`.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `cssModulesTokens.variableFiles` | `[]` | Extra stylesheets to read CSS variables from, relative to the workspace folder. |
| `cssModulesTokens.warnOnUndefinedVariables` | `true` | Warn on `var(--x)` references without a fallback that no indexed stylesheet defines. |
| `cssModulesTokens.ignoreVariables` | `[]` | Variable names never reported as undefined. A trailing `*` matches a prefix, for example `--runtime-*`. |

## Limitations

- CSS Module imports must be relative (`./Button.module.css`). Path aliases such as `@/styles/...` aren't resolved yet.
- SCSS `&-suffix` / `&__element` selectors aren't expanded into combined class names.
- Class names are found with a fast scanner rather than a full CSS parser, so unusual syntax may be missed.

## Development

```sh
npm install
npm run compile
```

Press F5 to launch an Extension Development Host on the `demo/` workspace. Run `npm run package` to build a `.vsix`.

## Releasing

1. Update `CHANGELOG.md` and run `npm version <version> --no-git-tag-version`.
2. Merge to `main` through a PR.
3. Tag the commit on `main` and push the tag:
   ```sh
   git tag -m "Release X.Y.Z" vX.Y.Z && git push origin vX.Y.Z
   ```

The `Publish` workflow checks that the tag is on `main` and matches `package.json`, builds the `.vsix`, publishes it to Open VSX, and attaches it to a GitHub release. If the version is already on Open VSX, for example after publishing locally, the publish step is skipped and only the release is created.

It authenticates with the `OVSX_PAT` repository secret when one is set. Otherwise it uses [trusted publishing](https://github.com/eclipse-openvsx/openvsx/wiki/Trusted-Publishing), which needs a trusted publisher registered on open-vsx.org for `rferreira98/css-modules-tokens`, workflow `publish.yml`, environment `publish`.

## License

[MIT](LICENSE)
