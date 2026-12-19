# Hooks, Skill Expansion, and Collapsed Pastes

Applies to `src/index.ts` and paste-capture handling in `src/editor.ts`.

## `input` hook and skill expansion (`src/index.ts`)

- **Stop on read failure without throwing.** If an `input` hook throws, Pi ignores the error and submits the original prompt anyway. Catch `SKILL.md` read errors, report via `ctx.ui.notify(..., "error")` (or `console.error` when `!ctx.hasUI`), restore the prompt only when `ctx.mode === "tui" && !ctx.ui.getEditorText()` (never overwrite a newer draft), and return `{ action: "handled" }`.
- **Event sources and modes.** Ignore `event.source === "extension"`. Do not hook history/context events; restored history must stay untouched. Expansion must work in `tui`, `rpc`, and `print` modes (never gate expansion on `ctx.hasUI`).
- **Idempotent TUI installation.** `session_start` fires on startup, resume, and `/reload`. Reset cached state on `session_start`, and install the editor/autocomplete wrappers only once per `ctx.ui` instance (`ctx.mode === "tui" && ctx.ui !== installedUI`).
- **Fresh reads and live settings.** Read `SKILL.md` from disk on every submission (strip frontmatter via `stripFrontmatter`, include `References are relative to ${dirname(path)}.`, deduplicate in first-mention order, preserve original text and images). Refresh the command catalog from `pi.getCommands()` when its signature changes so `resources_discover` and `/reload` updates work without restart. Check `pi.getSettings().enableSkillCommands !== false` dynamically: disabling it hides suggestions immediately while manual `/skill:<name>` mentions still expand.
- **Native leading `/skill:<name>` handoff.** Pi splits native commands only on a literal space or end-of-string (not `\n`). Return `undefined` to let Pi handle the prompt only when a single distinct skill is selected, `visible.startsWith("/skill:")`, and `text` starts with `/skill:<name>` followed by a space or end-of-string (even if that same skill is mentioned again later). Take over when a newline follows the first name or another skill is referenced.
- **Editor vs `input` command-suppression mismatch.**
  - In `editorCommands`, Pi has not yet intercepted built-in interactive commands (`BUILTIN_SPACE_COMMANDS`) or `!`/`!!` bash commands, and leading whitespace is trimmed (`trimLeading: true`, `bash: true`).
  - In `inputCommands`, only extension commands (`space` set: split on literal space only, so `/agents\n/skill:commit` still expands) and prompt templates (`whitespace` set: split on any whitespace, so `/summary\n/skill:commit` stays literal) apply, with `trimLeading: false` and `bash: false`.

## Collapsed-paste protection

- Large bracketed pastes appear as `[paste #N +M lines]` in `editor.getText()` and expand in `editor.getExpandedText()` on submission. Mentions inside collapsed pastes must stay literal.
- **Queued snapshots.** Compaction can queue multiple submissions before `input` hooks run, so `pastes` is a bounded FIFO queue (`MAX_PASTES`), not a single slot. Capture `{ visible, expanded }` on direct submit (`tui.input.submit`, `app.message.followUp`), backslash+Enter when `tui.input.submit` includes `shift+enter`/`shift+return`, and `confirmAutocomplete` returning `"submit"`. Roll back the capture if `editor.getText()` is still non-empty after `handleInput`.
- **Leading pasted skill guard.** Pi expands a leading `/skill:<name>` *after* `input` hooks even if `scan(visible)` found nothing. When `visible !== text` and `text` begins with a known `/skill:<name>` followed by space or end-of-string, return `{ action: "transform", text: " " + text }` to prevent native expansion.
- **Earlier `input` hook coexistence.** `consumePaste` must keep matching when an earlier extension (such as `@tintinweb/pi-subagents`) strips a leading prefix like `@main ` and leading whitespace from inside the expanded paste.
