# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.3] - 2026-12-19

### Added

- Add `AGENTS.md` (with a `CLAUDE.md` symlink) and progressive-disclosure `docs/` guides covering module boundaries, Pi runtime invariants, and test isolation. Extension behavior is unchanged.

## [0.1.2] - 2026-12-19

### Changed

- Rewrite the README around a multi-skill review example and clarify which mentions load skills. Extension behavior is unchanged.

## [0.1.1] - 2026-12-19

### Changed

- Publish to npm from GitHub Actions using trusted publishing with provenance. Extension behavior is unchanged.

## [0.1.0] - 2026-12-19

### Added

- Inline `/` and `/skill:` fuzzy skill discovery in prose with keyboard and mouse navigation, Tab insertion, and native leading-command passthrough.
- Live editor highlighting for valid explicit `/skill:<name>` mentions across wrapped lines, wide characters, combining marks, and cursor movement.
- Multi-skill expansion on submission that loads each distinct referenced skill once in order with its own reference directory while preserving the original prompt and images.
- Prose-aware scanning that ignores bare names, inline and fenced code (including blockquoted fences), `\/skill:` escapes, collapsed bracketed pastes, URIs/paths/routes, and leading built-in, extension, prompt, or shell commands.
- Support for TUI, RPC, and print modes, dynamic skill discovery (`resources_discover` and `/reload`), live `enableSkillCommands` updates, and coexistence with custom editors and stacked autocomplete providers.
