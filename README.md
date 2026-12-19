# pi-skill-mentions

**Mention multiple [Pi skills](https://docs.pi.dev/latest/skills) in one prompt, right where you need them.**

Pi's built-in `/skill:name` command loads one skill at the start of a prompt. With this extension, type `/` mid-sentence, pick a skill with `Tab`, and keep writing.

```text
This PR adds pagination to GET /orders.
Use /skill:api to check whether existing clients will break.
Use /skill:code-review to look for skipped or duplicate orders.
```

The model receives both sets of instructions with your message, so it doesn't have to guess which skills to read.

## Quick start

Try it for one session without changing your Pi settings.

```bash
pi -e npm:pi-skill-mentions
```

The extension uses [your existing skills](https://docs.pi.dev/latest/skills#add-it-to-pi). Pick any skill from your list to try the steps below.

1. Type `Use /` to browse skills. Keep typing to filter them. For example, `/rev` matches both `review` and `code-review`.
2. Choose a match with the arrow keys and press `Tab`. Choosing `code-review` gives you `Use /skill:code-review` with the mention highlighted.
3. Finish your request, adding more skills with `/` as needed. Press `Enter` to send.

To keep the extension for future sessions, install the npm package.

```bash
pi install npm:pi-skill-mentions
```

## What the model receives

In the pagination example, the model receives one prompt containing the `api` instructions, the `code-review` instructions, and your original message with any attached images. Each skill's instructions appear once, in order of first mention. The model decides how to apply them and in what order.

The extension reads each `SKILL.md` when you send, strips the frontmatter, and preserves the skill's directory for relative references.

**If the extension can't read a selected skill, it stops the entire submission and reports the error.** In TUI mode, it restores your message if the editor is empty and leaves any newer draft alone. A single leading skill command uses Pi's own loading and error handling.

## What stays literal?

The extension looks for full `/skill:name` mentions of known skills in prose. You can type them yourself or use `Tab`. To quote a command from a log, put it in backticks.

```text
The log says `/skill:commit failed`. Use /skill:code-review to find out why.
```

Here, only `code-review` loads.

| What you type or paste | What happens |
| --- | --- |
| `Use /rev` followed by `Enter` | Sends the text as written, even with suggestions open. |
| `Check GET /review` or `Open /skill:review/file` | Routes and paths stay literal, as do URLs and Markdown link targets. |
| `Explain \/skill:review` | The backslash lets you discuss a mention without loading it. |
| Inline or fenced code | Mentions stay literal, even in blockquoted fences or after an unclosed backtick. Indentation alone still counts as prose. |
| A paste Pi collapses into `[paste #1 +12 lines]` | Mentions inside the paste stay literal. You can still add a skill outside it. |

## Editor shortcuts

| Action | Keyboard or mouse |
| --- | --- |
| Move through matches | Use `Up`, `Down`, `PageUp`, `PageDown`, or the mouse wheel. |
| Insert a mention | Press `Tab` or click a match. Completing in the middle of a name replaces the rest of it and preserves trailing punctuation. |
| Close the list | Press `Esc` or click outside it. |

At the start of a prompt, `/` opens Pi's usual command menu. Existing absolute paths such as `/usr` take priority over skill suggestions. Type `/skill:` to search only skills.

## Compatibility

### Pi commands

- Pi handles a leading `/skill:name` followed by a space or the end of the prompt, even if you repeat the same skill. The extension takes over if you add a different skill or put a newline immediately after the first name.
- In the interactive editor, built-in and shell commands such as `/compact /skill:commit` and `!echo /skill:commit` don't load `commit`.
- Skill mentions in prompt template arguments stay literal across lines.
- Pi separates an extension command from its arguments at the first space. In `/agents /skill:review`, the mention stays literal, as do any mentions on later lines. If a newline immediately follows `/agents`, Pi treats the message as a regular prompt. The command doesn't run, and `/skill:review` on the next line loads `review`.

### Modes and other extensions

- Mentions work in new **TUI, RPC, and print** prompts. The extension skips restored history and input from other extensions. Suggestions, highlighting, and paste tracking require the TUI.
- In Pi settings, set **`enableSkillCommands`** to `false` to hide suggestions immediately. Manually typed mentions still work.
- Skills registered through `resources_discover` or `/reload` appear in suggestions automatically.
- A **custom editor** registered first keeps its rendering and key bindings, including how it handles `Enter`. Paste tracking still works, as does `Tab` if the editor uses Pi's autocomplete provider. The bundled editor previews matches automatically, highlights mentions, and sends `Use /rev` unchanged when you press `Enter` with suggestions open.
- Load **`@tintinweb/pi-subagents`** first so `@agent` routing runs before skill expansion. Stripping the `@main` prefix preserves collapsed paste protection.

## Installation options

To install directly from GitHub, run `pi install git:github.com/yulongq/pi-skill-mentions`. Run `/reload` in Pi after updating the extension or editing a local checkout.

To remove the npm installation, run `pi remove npm:pi-skill-mentions`.

## Development

Requires Node.js 24 or later.

```bash
npm ci --ignore-scripts
npm run check
npm pack --dry-run
```

The test suite runs against an isolated temporary Pi home and project directory and requires no model credentials or network access.

This project is licensed under the [MIT License](LICENSE).
