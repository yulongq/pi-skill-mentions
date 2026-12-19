# pi-skill-mentions

Inline `/` skill discovery, live editor highlighting, and multi-skill expansion for [Pi](https://pi.dev).

Mention any number of skills directly inside natural prose:

```text
First /skill:code-review the patch, then /skill:commit the approved changes.
```

On submission, each distinct referenced skill is loaded once in order of first appearance (with frontmatter stripped and its own reference directory attached) and prepended to your prompt, keeping your original message and attached images intact.

## Installation

Install from npm:

```bash
pi install npm:pi-skill-mentions
```

Or install directly from GitHub:

```bash
pi install git:github.com/yulongq/pi-skill-mentions
```

Try it for a single session without modifying settings:

```bash
pi -e npm:pi-skill-mentions
```

After updating or editing a local checkout, run `/reload` inside Pi. To uninstall:

```bash
pi remove npm:pi-skill-mentions
```

## Usage

### Inline discovery & completion

Type `/` or `/skill:` anywhere in prose (including after spaces, newlines, quotes, brackets, or CJK punctuation) to browse and fuzzy-filter discovered skills. For example, typing `/review` matches both `review` and `code-review`.

- **Navigate:** `↑`, `↓`, `PageUp`, `PageDown`, or scroll with the mouse wheel.
- **Insert:** Press `Tab` (or click an item) to insert `/skill:<name>`. If your cursor is inside a token, the full token suffix is replaced while preserving trailing punctuation such as `.` or `)`.
- **Dismiss:** Press `Esc` or click outside the preview list.
- **Submit (`Enter`):** Submitting a bare skill search such as `/commit` or `Use /rev` sends your text as written. Explicit `/skill:` prefixes, built-in commands, extension commands, and filesystem paths retain Pi's native `Enter` behavior.
- **Leading commands:** Typing `/` at the start of line 0 continues to use Pi's native command menu.

### Live highlighting

Valid explicit `/skill:<name>` mentions are highlighted in the editor as you type (using your theme's `selectList.selectedText` style), accurately tracking line wrapping, CJK/wide characters, emoji, combining marks, and cursor movement without coloring editor borders, code spans, or fenced code blocks.

### Multi-skill expansion & native passthrough

- **Multiple skills:** Distinct `/skill:<name>` mentions expand once each, in order of first appearance, into `<skill name="..." location="...">` blocks with `References are relative to <dir>.` and frontmatter removed. Duplicate mentions are deduplicated.
- **Native single-command passthrough:** A single leading `/skill:<name>` followed by a space (or end of input) — including when that same skill is mentioned again later in the prompt — passes straight through to Pi's native skill expansion. A leading `/skill:<name>` followed by a newline is expanded by this extension because Pi's native command splitter splits on spaces only.
- **Fail-safe loading:** If reading any referenced `SKILL.md` fails, the entire submission is aborted with an error notification rather than sending the prompt without the skill, and the prompt is restored if the editor is empty (leaving any newer draft untouched).

## Parsing & safety guarantees

Only explicit `/skill:<name>` mentions matching a loaded skill in prose invoke skills. Everything else stays literal:

| Context | Example | Behavior |
| --- | --- | --- |
| Explicit skill in prose | `Run /skill:commit.` / `先用（/skill:review）` | Expands skill |
| Bare slash name | `先别跑 /commit` / `GET /review 200` | Stays literal |
| Inline code & unclosed backticks | `` `/skill:commit` `` / ``` ``x ` /skill:commit`` ``` | Stays literal |
| Fenced & blockquoted code | ```` ``` ```` / `~~~` / ```` > ``` ```` | Stays literal |
| Escaped slash | `\/skill:commit` / `\\/skill:commit` | Stays literal |
| Collapsed bracketed paste | `[paste #1 +12 lines]` containing `/skill:commit` | Stays literal (even at start of prompt, on follow-up `Alt+Enter`, backslash-`Enter`, or after an earlier hook strips a leading prefix) |
| Paths, routes, URIs & links | `https://host/skill:review`, `~/skill:commit`, `/skill:commit/file`, `/skill:commit.md`, `[doc](/skill:review)`, `/skill:commit?x=1`, `/skill:commit#top` | Stays literal |
| Built-in, shell & prompt commands | `/compact /skill:commit`, `!echo /skill:commit`, `/summary\n/skill:commit` | Stays literal |
| Extension commands | `/agents /skill:commit` vs `/agents\n/skill:commit` | Space-separated arguments stay literal; a newline after the command still allows inline skills below because Pi matches extension commands on spaces only |
| Indented chat lines | `    Use /skill:commit` | Treated as ordinary prose (expands skill) |

**Filesystem path precedence:** If an unprefixed `/<segment>` matches an existing absolute path on disk (for example `/usr`), native filesystem path completion takes precedence over fuzzy skill matches (such as `user-review`). Type `/skill:` explicitly when searching for a skill whose name overlaps with a filesystem path.

## Modes, settings & compatibility

- **TUI, RPC, and print modes:** Interactive suggestions, highlighting, and paste tracking run in TUI mode. Explicit `/skill:<name>` expansion works in TUI, RPC, and print modes on new prompts; restored session history is never rescanned, and extension-originated inputs (`source === "extension"`) are left untouched.
- **Dynamic discovery & reloads:** The skill and command catalog updates dynamically from Pi's command registry, picking up skills and prompt templates added via `resources_discover`, updated via `/reload`, or edited on disk without restarting Pi.
- **`enableSkillCommands` setting:** Disabling `enableSkillCommands` in Pi settings immediately suppresses inline skill suggestions without a reload while still expanding manually typed `/skill:<name>` mentions.
- **Custom editor coexistence:** If another extension already registered a custom editor component before `pi-skill-mentions`, that editor keeps its own rendering and key handling. `pi-skill-mentions` still registers its stacked autocomplete provider (usable via `Tab` when the editor uses Pi's provider) and paste-tracking wrapper. Automatic previews, live highlighting, and custom `Enter` handling belong to the bundled editor.
- **Coexistence with `@tintinweb/pi-subagents`:** When loading `@tintinweb/pi-subagents` alongside `pi-skill-mentions`, load `@tintinweb/pi-subagents` first so `@agent` routing runs before inline skill expansion (and `@main ` prefix stripping preserves collapsed-paste protection).

## Development

Requires Node.js 24 or later.

```bash
npm ci --ignore-scripts
npm run check
npm pack --dry-run
```

The test suite runs against an isolated temporary Pi home and project directory and requires no model credentials or network access.

## License

[MIT](LICENSE)
