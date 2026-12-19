# pi-skill-mentions

Inline `/...` and `/skill:...` discovery, highlighting, and multi-skill expansion for Pi (`@earendil-works/pi-coding-agent` + `@earendil-works/pi-tui`).

## Runtime and validation

- **No build step.** Node.js >= 24 and Pi execute `./src/index.ts` directly with native type stripping. Keep code valid under `tsconfig.json` and keep zero runtime `dependencies` (only Node built-ins and Pi `peerDependencies`).
- **Validate before finishing.** Run `npm run check` (`tsc --noEmit` + `node --test tests/*.test.ts`) and `npm pack --dry-run`.

## Module boundaries

- `src/mentions.ts` — pure prose scanner (`scan`). Keep free of Pi, TUI, and filesystem imports.
- `src/highlight.ts` — pure rendered-row highlighter (`highlights`). Depends only on `CURSOR_MARKER` and `renderFakeCursor` from `@earendil-works/pi-tui`.
- `src/editor.ts` — TUI-only autocomplete wrapper, `SkillEditor`, preview UI, and collapsed-paste capture.
- `src/index.ts` — Pi extension entrypoint (`session_start` and `input` hooks), dynamic command catalog cache, paste queue, and `<skill>` expansion.

## Detailed guides

Read the matching guide before editing its area:

- [Hooks, expansion, and collapsed pastes](docs/hooks-and-expansion.md) — before changing `src/index.ts`, `session_start`/`input` hooks, skill expansion, command suppression, or collapsed-paste capture/consumption.
- [Prose scanner](docs/scanner.md) — before changing `src/mentions.ts` or mention parsing/code-shielding rules.
- [TUI editor, autocomplete, and highlighting](docs/tui-editor.md) — before changing `src/editor.ts` or `src/highlight.ts` (custom editor coexistence, `Enter`/`Tab` behavior, preview lifecycle, ANSI highlighting).
- [Testing](docs/testing.md) — before adding or editing tests in `tests/`.
