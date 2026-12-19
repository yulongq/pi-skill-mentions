# TUI Editor, Autocomplete, and Highlighting

Applies to `src/editor.ts` and `src/highlight.ts`. See [hooks-and-expansion.md](hooks-and-expansion.md#collapsed-paste-protection) before changing paste-capture logic in `handleInput`.

## Editor and autocomplete (`src/editor.ts`)

- **Coexist with custom editors and stacked providers.** If `ui.getEditorComponent()` already returns a factory, keep that editor instance (and its rendering/keybindings) and only wrap `handleInput` for paste capture. When creating `SkillEditor`, pass `{ embedWorkingStatus: true }`. Track this extension's autocomplete items via the `own` `WeakSet` so other providers pass through untouched.
- **Enter vs Tab and path priority.** Pressing `Enter` on a bare skill search (`!prefix.startsWith("/skill:")`) must submit the typed text unchanged — both in `SkillEditor`'s preview and in `CustomEditor`'s forced autocomplete menu when `SkillEditor` is active — while `Enter` on explicit `/skill:` prefixes or non-skill commands/paths keeps Pi's native behavior. (A third-party custom editor keeps its own `Enter` handling.) Existing absolute paths (`existsSync(prefix)`) take priority over bare fuzzy skill matches; `/skill:` searches only skills.
- **`CombinedAutocompleteProvider` multiline quirk.** Pi's built-in provider treats line-start `/word` as a slash command even on `line > 0` (blocking `Tab` and doubling `/` on absolute paths, including quoted paths). Preserve the `line > 0` workarounds in `shouldTriggerFileCompletion`, `applyCompletion`, and `suggest`.
- **Preview lifecycle.** Do not open preview on bracketed pastes (including multi-chunk `\x1b[200~`...`\x1b[201~`), undo, history navigation, cursor up/down, or yank/yankPop. Dismiss on programmatic edits (`setText`, `insertTextAtCursor`), outside mouse press/click, or when an outer provider synchronously blocks `shouldTriggerFileCompletion` on `Tab`.

## Cursor-anchored ANSI highlighting (`src/highlight.ts`)

- Map mention spans via UTF-16 non-whitespace offsets anchored at Pi's fake cursor (`CURSOR_MARKER + renderFakeCursor` when focused, else `renderFakeCursor`) so scrolled viewports with duplicate text above cannot shift highlights.
- Skip ANSI CSI/OSC/APC sequences without splitting them, and preserve `visibleWidth(row) === width` across both body and `paddingX`-padded preview rows.
