# Prose Scanner

Applies to `src/mentions.ts`. Keep this module free of Pi, TUI, and filesystem imports.

- **Explicit vs bare mentions.** Only `explicit` (`/skill:<name>`) mentions load skills or receive editor highlighting; bare `/name` tokens exist only for discovery.
- **`end` vs `rawEnd` distinction.** `end` strips trailing `.` and `:` for matching/highlighting (e.g. `/skill:commit.`), while `rawEnd` retains them so mid-token typing like `/Tool_A.` or `/Tool_A.v2:` stays active for completion and `Tab` preserves trailing punctuation.
- **Prose vs code and literal shields.** Indentation alone is prose, not a code block. Unclosed inline backticks or fenced blocks shield the remainder of the draft. Fenced blocks track delimiter char (`` ` `` vs `~`), minimum closing length, CRLF, and blockquote `>` depth (a shallower quote prefix ends a blockquoted fence). Keep `\/` escapes, Markdown link targets `](...)`, URLs, paths, routes, and continuation punctuation literal.
