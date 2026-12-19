import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test, { after } from "node:test";
import { setImmediate } from "node:timers/promises";
import type {
  CustomEditor, Extension, ExtensionContext, ExtensionUIContext,
  InputEvent, KeybindingsManager as AppKeybindingsManager, SlashCommandInfo,
} from "@earendil-works/pi-coding-agent";
import type { AutocompleteProvider, EditorComponent, TUI, TuiMouseEvent } from "@earendil-works/pi-tui";

// Pi reads HOME at import time.
const root = mkdtempSync(join(tmpdir(), "pi-skill-mentions-"));
const originalCwd = process.cwd();
const agentDir = join(root, "agent");
const cwd = join(root, "project");
mkdirSync(cwd);
process.chdir(cwd);
process.env.HOME = root;
process.env.PI_CODING_AGENT_DIR = agentDir;
process.env.PI_OFFLINE = "1";
const {
  DefaultResourceLoader, ExtensionRunner, SessionManager, SettingsManager,
  ModelRegistry, ModelRuntime, initTheme, parseSkillBlock, getSelectListTheme,
} = await import("@earendil-works/pi-coding-agent");
const {
  CombinedAutocompleteProvider, Editor, KeybindingsManager, TUI_KEYBINDINGS,
  setKeybindings, stripTerminalSequences, visibleWidth, CURSOR_MARKER,
} = await import("@earendil-works/pi-tui");
const repo = resolve(import.meta.dirname, "..");
const baseSkillNames = ["commit", "review", "code-review", "api", "Tool_A.v2:check", "user-review"];
function writeSkill(name: string, body = `Body of ${name}.`, description = `Try ${name}`) {
  const dir = join(agentDir, "skills", name);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "SKILL.md");
  writeFileSync(path, `---\nname: ${name}\ndescription: ${description}\n---\n${body}\n`);
  return path;
}
for (const name of baseSkillNames) writeSkill(name);

const settingsManager = SettingsManager.inMemory({ packages: [repo] }, { projectTrusted: false });
const loader = new DefaultResourceLoader({ cwd, agentDir, settingsManager, noContextFiles: true });
await loader.reload();
const { extensions, errors, warnings, runtime } = loader.getExtensions();
const skills: SlashCommandInfo[] = loader.getSkills().skills.map(skill => ({
  name: "skill:" + skill.name, source: "skill", description: skill.description, sourceInfo: skill.sourceInfo,
}));
let extraCommands: SlashCommandInfo[] = [];
let includeBaseSkills = true;
runtime.getCommands = () => [
  ...(includeBaseSkills ? skills : []),
  ...extraCommands,
  {
    name: "summary", source: "prompt",
    sourceInfo: { path: "summary.md", source: "local", origin: "top-level", scope: "user" },
  },
  {
    name: "agents", source: "extension",
    sourceInfo: { path: "agents.ts", source: "local", origin: "top-level", scope: "user" },
  },
];
runtime.getSettings = () => settingsManager.getSettings();

// In-test mock for an earlier extension (such as @tintinweb/pi-subagents) that provides
// @agent autocomplete and strips a leading "@main " prefix before pi-skill-mentions runs.
let mockInstalledUI: ExtensionUIContext | undefined;
const mockAtMentions: Extension = {
  path: "mock-at-mentions",
  resolvedPath: "mock-at-mentions",
  sourceInfo: { path: "mock-at-mentions", source: "local", origin: "top-level", scope: "temporary" },
  handlers: new Map([
    ["session_start", [async (_event, ctx) => {
      const extCtx = ctx as ExtensionContext;
      if (extCtx.mode !== "tui" || extCtx.ui === mockInstalledUI) return;
      mockInstalledUI = extCtx.ui;
      extCtx.ui.addAutocompleteProvider(current => ({
        async getSuggestions(lines, line, col, options) {
          const before = (lines[line] ?? "").slice(0, col);
          const match = /(?:^|\s)(@[a-z]*)$/i.exec(before);
          if (match) {
            const prefix = match[1]!;
            const items = [
              { value: "@explore", label: "@explore", description: "Mock explore agent" },
              { value: "@main", label: "@main", description: "Mock main agent" },
            ].filter(item => item.value.startsWith(prefix));
            if (items.length) return { prefix, items };
          }
          return current.getSuggestions(lines, line, col, options);
        },
        applyCompletion(lines, line, col, item, prefix) {
          return current.applyCompletion(lines, line, col, item, prefix);
        },
        shouldTriggerFileCompletion(lines, line, col) {
          return current.shouldTriggerFileCompletion?.(lines, line, col) ?? true;
        },
      }));
    }]],
    ["input", [async (event) => {
      const { text } = event as InputEvent;
      const stripped = text.replace(/^@main\s+/, "");
      if (stripped !== text) return { action: "transform", text: stripped };
    }]],
  ]),
  tools: new Map(),
  messageRenderers: new Map(),
  commands: new Map(),
  flags: new Map(),
  shortcuts: new Map(),
};

const registry = new ModelRegistry(await ModelRuntime.create({ refreshOnCreate: false }));
const runner = new ExtensionRunner([mockAtMentions, ...extensions], runtime, cwd, SessionManager.inMemory(cwd), registry);
const failures: string[] = [];
runner.onError(error => failures.push(error.error));
after(async () => {
  try {
    await runner.emit({ type: "session_shutdown", reason: "quit" });
    assert.deepEqual(failures, []);
  } finally {
    process.chdir(originalCwd);
    rmSync(root, { recursive: true, force: true });
  }
});
initTheme("dark", false);
const keybindings = new KeybindingsManager({
  ...TUI_KEYBINDINGS,
  "app.message.followUp": { defaultKeys: "alt+enter", description: "Queue follow-up message" },
});
setKeybindings(keybindings);

let provider: AutocompleteProvider;
let editor: EditorComponent;
let submitted = "";
let followUpSubmitted = "";
let renderCount = 0;
let addProviderCalls = 0;
let setEditorCalls = 0;
const notices: string[] = [];
const theme = {
  borderColor: (text: string) => text,
  selectList: { ...getSelectListTheme(), selectedText: (s: string) => "\x1b[36m" + s + "\x1b[39m" },
};
const tui = { terminal: { rows: 16 }, requestRender() { renderCount++; } } as TUI;

async function start(previous?: EditorComponent) {
  const commands = settingsManager.getEnableSkillCommands() ? skills : [];
  provider = new CombinedAutocompleteProvider([{ name: "model" }, ...commands], cwd);
  addProviderCalls = 0;
  setEditorCalls = 0;
  runner.setUIContext({
    ...runner.getUIContext(),
    addAutocompleteProvider(wrap) {
      addProviderCalls++;
      provider = wrap(provider);
    },
    notify(message) { notices.push(message); },
    getEditorText() { return editor.getText(); },
    setEditorText(text) { editor.setText(text); },
    getEditorComponent() { return previous && (() => previous); },
    setEditorComponent(factory) {
      setEditorCalls++;
      assert.ok(factory);
      editor = factory(tui, theme, keybindings as unknown as AppKeybindingsManager);
      editor.setAutocompleteProvider?.(provider);
      editor.onSubmit = text => { submitted = text; };
      const custom = editor as unknown as CustomEditor;
      custom.onAction?.("app.message.followUp", () => {
        const text = (editor.getExpandedText?.() ?? editor.getText()).trim();
        editor.setText("");
        followUpSubmitted = text;
      });
    },
  }, "tui");
  await runner.emit({ type: "session_start", reason: "startup" });
  assert.deepEqual(failures, []);
}
await start();

const existingRootDir = existsSync("/usr") ? "/usr" : "/" + agentDir.split("/").filter(Boolean)[0]!;

test("the standalone package loads cleanly without errors or warnings", () => {
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings ?? [], []);
  assert.equal(extensions.length, 1);
  const local = extensions[0];
  assert.equal(local?.resolvedPath, join(repo, "src/index.ts"));
  assert.ok(local?.handlers.has("session_start"));
  assert.ok(local?.handlers.has("input"));
  assert.ok("embedWorkingStatus" in editor && editor.embedWorkingStatus);
});

test("coexistence with stacked @ autocomplete and inline / skill completion", async () => {
  const signal = new AbortController().signal;
  const atResult = await provider.getSuggestions(["@exp"], 0, 4, { signal });
  assert.ok(atResult?.items.some(item => item.value.includes("explore")));
  const slashResult = await provider.getSuggestions(["@explore /comm"], 0, 14, { signal });
  assert.ok(slashResult?.items.some(item => item.label === "/skill:commit"));
});

test("ordinary prose stays intact, including on Enter with suggestions open", async () => {
  for (const text of ["先别跑 /commit", "GET /review 200", "看看 /api 为什么 404", "Run /unknown"]) {
    await type(text);
    editor.handleInput("\r");
    assert.equal(submitted, text);
    assert.deepEqual(await runner.emitInput(submitted, undefined, "interactive"), { action: "continue" });
  }
});

test("distinct skills load once in order with their own base dirs, preserving the question and images", async () => {
  const text = "先 /skill:code-review 再 /skill:commit（/skill:code-review），忽略 `/skill:api`";
  const images = [{ type: "image" as const, mimeType: "image/png", data: "fixture" }];
  const result = await runner.emitInput(text, images, "interactive", "steer");
  assert.equal(result.action, "transform");
  assert.deepEqual(result.images, images);
  const parsed = parseSkillBlock(result.text);
  assert.equal(parsed?.userMessage, text);
  assert.equal(parsed?.name, "code-review");
  assert.deepEqual([...result.text.matchAll(/Body of ([-\w]+)\./g)].map(m => m[1]), ["code-review", "commit"]);
  for (const name of ["code-review", "commit"]) {
    assert.ok(result.text.includes(`References are relative to ${join(agentDir, "skills", name)}.`));
  }
  assert.ok(!result.text.includes("description:"));
});

test("Pi retains its single leading command, including when the name is also mentioned later", async () => {
  assert.deepEqual(await runner.emitInput("/skill:review then /skill:review", undefined, "interactive"),
    { action: "continue" });
  const result = await runner.emitInput("/skill:review\nlook at this", undefined, "interactive");
  assert.equal(result.action, "transform");
});

test("prompt template arguments stay literal even with a newline after the command", async () => {
  const text = "/summary\nUse /skill:commit";
  editor.setText(text);
  assert.ok(!editor.render(70).some(row => row.includes("\x1b[36m")));
  assert.equal((await runner.emitInput(text, undefined, "interactive")).action, "continue");
});

test("built-in commands and bash commands stay literal, while extension commands with newlines still expand", async () => {
  for (const text of ["/compact preserve /skill:commit", "!echo /skill:commit", "!!ls /skill:commit"]) {
    editor.setText(text);
    assert.ok(!editor.render(70).some(row => row.includes("\x1b[36m")), text);
  }
  await type("/compact /comm");
  assert.ok(!screen().includes("/skill:commit"));
  await type("!echo /comm");
  assert.ok(!screen().includes("/skill:commit"));

  const extNewline = "/agents\nUse /skill:commit";
  editor.setText(extNewline);
  assert.ok(editor.render(70).some(row => row.includes("\x1b[36m")));
  const result = await runner.emitInput(extNewline, undefined, "interactive");
  assert.equal(result.action, "transform");
  assert.match(result.text, /Body of commit\./);
});

test("a collapsed paste cannot invoke a skill, even at the start, and unknown pasted skills stay untouched", async () => {
  const log = "/skill:commit " + "log\n".repeat(12);
  editor.setText("");
  editor.handleInput("\x1b[200~" + log + "\x1b[201~");
  assert.match(editor.getText(), /paste #/);
  editor.handleInput("\r");
  const alone = await runner.emitInput(submitted, undefined, "interactive");
  assert.equal(alone.action, "transform");
  assert.equal(alone.text.trim(), log.trim());
  assert.ok(!alone.text.startsWith("/skill:"));

  const unknownLog = "/skill:nonexistent " + "log\n".repeat(12);
  editor.setText("");
  editor.handleInput("\x1b[200~" + unknownLog + "\x1b[201~");
  editor.handleInput("\r");
  assert.deepEqual(await runner.emitInput(submitted, undefined, "interactive"), { action: "continue" });

  editor.setText("Logs: ");
  editor.handleInput("\x1b[200~" + log + "\x1b[201~");
  editor.insertTextAtCursor?.(" now /skill:review");
  editor.handleInput("\r");
  const both = await runner.emitInput(submitted, undefined, "interactive");
  assert.equal(both.action, "transform");
  assert.ok(both.text.includes("Body of review."));
  assert.ok(!both.text.includes("Body of commit."));
  assert.ok(both.text.endsWith(submitted));
});

test("follow-up, backslash-enter submit, non-submitting backslash-enter, and @main prefix stripping protect pastes", async () => {
  const log = "/skill:commit\n".repeat(12);

  // Follow-up submit (Alt+Enter) captures collapsed paste.
  followUpSubmitted = "";
  editor.setText("Logs: ");
  editor.handleInput("\x1b[200~" + log + "\x1b[201~");
  editor.handleInput("\x1b\r");
  assert.ok(followUpSubmitted.includes("/skill:commit"));
  assert.deepEqual(await runner.emitInput(followUpSubmitted, undefined, "interactive", "followUp"), { action: "continue" });

  // Non-submitting backslash + Enter inserts a newline and rolls back its capture, then real submit still protects paste.
  editor.setText("Logs: ");
  editor.handleInput("\x1b[200~" + log + "\x1b[201~");
  editor.handleInput("\\");
  editor.handleInput("\r");
  assert.ok(editor.getText().includes("\n"));
  editor.handleInput("\r");
  assert.deepEqual(await runner.emitInput(submitted, undefined, "interactive"), { action: "continue" });

  // Rebound shift+enter submit with backslash + Enter (shouldSubmitOnBackslashEnter).
  keybindings.setUserBindings({ "tui.input.submit": "shift+enter", "tui.input.newLine": "enter" });
  try {
    submitted = "";
    editor.setText("Logs: ");
    editor.handleInput("\x1b[200~" + log + "\x1b[201~");
    editor.handleInput("\\");
    editor.handleInput("\r");
    assert.ok(submitted.includes("/skill:commit"));
    assert.deepEqual(await runner.emitInput(submitted, undefined, "interactive"), { action: "continue" });
  } finally {
    keybindings.setUserBindings({});
  }

  // Coexistence with an earlier input hook stripping "@main " (and leading whitespace from paste) before our hook.
  for (const pasted of [
    "/skill:commit " + "log\n".repeat(12),
    "\nUse /skill:commit " + "log\n".repeat(12),
    "\n/skill:commit " + "log\n".repeat(12),
  ]) {
    submitted = "";
    editor.setText("@main ");
    editor.handleInput("\x1b[200~" + pasted + "\x1b[201~");
    editor.handleInput("\r");
    const mainResult = await runner.emitInput(submitted, undefined, "interactive");
    assert.equal(mainResult.action, "transform");
    assert.ok(!mainResult.text.includes("Body of commit."), pasted);
    assert.ok(!mainResult.text.startsWith("/skill:"), pasted);
  }

  // Completing line 0 on Enter/Alt+Enter while line 1 holds a collapsed paste refreshes the captured snapshot.
  const reviewLog = "log /skill:review\n".repeat(12);
  for (const submitKey of ["\r", "\x1b\r"] as const) {
    submitted = "";
    followUpSubmitted = "";
    editor.setText("");
    editor.handleInput("\n");
    editor.handleInput("\x1b[200~" + reviewLog + "\x1b[201~");
    editor.handleInput("\x1b[A"); // move to line 0
    for (const ch of "/skill:comm") editor.handleInput(ch);
    await setImmediate();
    editor.handleInput(submitKey);
    const sent = submitKey === "\r" ? submitted : followUpSubmitted;
    assert.ok(sent.startsWith("/skill:commit "), sent);
    assert.deepEqual(
      await runner.emitInput(sent, undefined, "interactive", submitKey === "\r" ? undefined : "followUp"),
      { action: "continue" },
    );
  }
});

test("a second submission during compaction cannot expose an earlier paste", async () => {
  editor.setText("Log: ");
  editor.handleInput("\x1b[200~" + "/skill:commit\n".repeat(12) + "\x1b[201~");
  editor.handleInput("\r");
  const first = submitted;
  editor.setText("Now /skill:review");
  editor.handleInput("\r");
  assert.equal((await runner.emitInput(first, undefined, "interactive")).action, "continue");
  assert.equal((await runner.emitInput(submitted, undefined, "interactive")).action, "transform");
});

async function type(text: string) {
  editor.setText("");
  for (const key of text) editor.handleInput(key);
  await setImmediate();
}

function screen(width = 76) {
  return editor.render(width).map(stripTerminalSequences).join("\n");
}

test("inline slash browses skills, fuzzy filtering and Tab insert an explicit command", async () => {
  await type("Use /");
  assert.match(screen(), /\/skill:commit/);
  for (const key of "review") editor.handleInput(key);
  await setImmediate();
  assert.match(screen(), /\/skill:code-review/);
  editor.handleInput("\x1b[B");
  editor.handleInput("\t");
  await setImmediate();
  assert.equal(editor.getText(), "Use /skill:code-review ");
});

test("a leading route still permits inline completion, and a programmatic edit clears the selection", async () => {
  await type("/api/health 404\n查一下（/Tool_A.v2:c");
  assert.match(screen(), /\/skill:Tool_A.v2:check/);
  editor.insertTextAtCursor?.(")");
  assert.ok(!screen().includes("/skill:Tool_A.v2:check"));
});

test("dots and colons mid-token keep completion active, and Tab before trailing punctuation preserves it", async () => {
  await type("Use /Tool_A.");
  assert.match(screen(), /\/skill:Tool_A.v2:check/);
  await type("Use /Tool_A.v2:");
  assert.match(screen(), /\/skill:Tool_A.v2:check/);
  editor.handleInput("\t");
  await setImmediate();
  assert.equal(editor.getText(), "Use /skill:Tool_A.v2:check ");

  editor.setText("See /comm.");
  editor.handleInput("\x1b[D");
  editor.handleInput("\t");
  await setImmediate();
  assert.equal(editor.getText(), "See /skill:commit.");
});

test("the first command still uses Pi's native fuzzy menu and command handling", async () => {
  await type("/mod");
  assert.match(screen(), /model/);
  editor.handleInput("\t");
  assert.equal(editor.getText(), "/model ");
  await type("/com");
  assert.match(screen(), /skill:commit/);
  editor.handleInput("\t");
  assert.equal(editor.getText(), "/skill:commit ");
});

test("Enter submits bare skill searches as written, while completing explicit leading /skill: commands and normal commands", async () => {
  for (const text of ["/commit", "/comm", "/skill:review 先别跑 /commit"]) {
    await type(text);
    submitted = "";
    editor.handleInput("\r");
    assert.equal(submitted, text);
  }
  await type("/skill:comm");
  submitted = "";
  editor.handleInput("\r");
  assert.equal(submitted, "/skill:commit");

  await type("/mod");
  submitted = "";
  editor.handleInput("\r");
  assert.equal(submitted, "/model");

  // Inline Tab-opened multi-item menu: Enter on bare search submits as written, Enter on explicit /skill: applies.
  await type("Use /rev");
  editor.handleInput("\x1b"); // dismiss preview
  editor.handleInput("\t");   // open native forced autocomplete with multiple skills
  await setImmediate();
  submitted = "";
  editor.handleInput("\r");
  assert.equal(submitted, "Use /rev");

  await type("Use /skill:rev");
  editor.handleInput("\x1b");
  editor.handleInput("\t");
  await setImmediate();
  submitted = "";
  editor.handleInput("\r");
  assert.equal(submitted, "");
  assert.match(editor.getText(), /^Use \/skill:(?:review|code-review) $/);
});

test("Tab inside a token replaces the entire suffix, preserving punctuation and cursor", async () => {
  editor.setText('Use ("/commXX") later');
  for (let i = 0; i < 'XX") later'.length; i++) editor.handleInput("\x1b[D");
  editor.handleInput("\t");
  await setImmediate();
  editor.handleInput("!");
  assert.equal(editor.getText(), 'Use ("/skill:commit!") later');
});

test("paths are still completed by the native provider, including Tab+Enter and multiline line 2", async () => {
  for (const text of [`Read ${agentDir}/skills/`, `Read ${existingRootDir}`]) {
    const signal = new AbortController().signal;
    const native = new CombinedAutocompleteProvider([], cwd);
    const expected = await native.getSuggestions([text], 0, text.length, { signal });
    const item = expected?.items[0];
    assert.ok(item);
    const result = await provider.getSuggestions([text], 0, text.length, { signal });
    assert.deepEqual(result?.items[0], item);
    await type(text);
    assert.ok(screen().includes(item.label));
    editor.handleInput("\t");
    await setImmediate();
    assert.equal(editor.getText(), "Read " + item.value);
  }

  // Forced Tab path menu (2+ native items) followed by Enter must apply the path instead of submitting raw text.
  const baseProvider = provider;
  const customEditor = editor as unknown as CustomEditor;
  const multiPathProvider: AutocompleteProvider = {
    async getSuggestions(lines, line, col, options) {
      if (lines[line]?.slice(0, col) === "Read /multi") {
        return {
          prefix: "/multi",
          items: [
            { value: "/multi-one/", label: "multi-one/" },
            { value: "/multi-two/", label: "multi-two/" },
          ],
        };
      }
      return baseProvider.getSuggestions(lines, line, col, options);
    },
    applyCompletion(lines, line, col, item, prefix) {
      return baseProvider.applyCompletion(lines, line, col, item, prefix);
    },
    shouldTriggerFileCompletion(lines, line, col) {
      return baseProvider.shouldTriggerFileCompletion?.(lines, line, col) ?? true;
    },
  };
  customEditor.setAutocompleteProvider(multiPathProvider);
  try {
    editor.setText("Read /multi");
    editor.handleInput("\t"); // opens native forced menu with 2 path items while fragment() is truthy
    await setImmediate();
    submitted = "";
    editor.handleInput("\r");
    assert.equal(submitted, "");
    assert.equal(editor.getText(), "Read /multi-one/");
  } finally {
    customEditor.setAutocompleteProvider(baseProvider);
  }

  // Line 2 starting with "/": /mod must not offer /model slash command; existingRootDir and dir paths must offer files.
  editor.setText("First line\n/mo");
  editor.handleInput("d");
  await setImmediate();
  assert.ok(!screen().includes("model"));

  editor.setText(`First line\n${existingRootDir.slice(0, -1)}`);
  editor.handleInput(existingRootDir.at(-1)!);
  await setImmediate();
  assert.ok(!screen().includes("skill:user-review"));
  editor.handleInput("\t");
  await setImmediate();
  assert.match(editor.getText(), new RegExp(`^First line\\n${existingRootDir}/`));

  editor.setText(`First line\n${agentDir}/skills`);
  editor.handleInput("/");
  await setImmediate();
  assert.match(screen(), /commit\//);
  editor.handleInput("\t");
  await setImmediate();
  assert.match(editor.getText(), /^First line\n.*\/skills\/.+\//);

  // Line 2 quoted absolute path with spaces must not double "/" or put cursor outside closing quote.
  const quotedPath = provider.applyCompletion(
    ["Line 1", "/My"],
    1,
    3,
    { value: '"/My Dir/"', label: "My Dir/" },
    "/My",
  );
  assert.deepEqual(quotedPath, { lines: ["Line 1", '"/My Dir/"'], cursorLine: 1, cursorCol: 9 });
  const quotedWithTrailing = provider.applyCompletion(
    ["Line 1", '/My"'],
    1,
    3,
    { value: '"/My Dir/"', label: "My Dir/" },
    "/My",
  );
  assert.deepEqual(quotedWithTrailing, { lines: ["Line 1", '"/My Dir/"'], cursorLine: 1, cursorCol: 9 });
});

test("Tab preview survives an in-flight slow autocomplete task and dismisses immediately if blocked", async () => {
  const baseProvider = provider;
  const customEditor = editor as unknown as CustomEditor;
  let releaseSlow!: () => void;
  const slowDone = new Promise<void>(resolve => { releaseSlow = resolve; });
  let slowStarted = false;
  let blockTrigger = false;

  const slowProvider: AutocompleteProvider = {
    async getSuggestions(lines, line, col, options) {
      if (!options.force && lines[line]?.slice(0, col) === "@slow") {
        slowStarted = true;
        await slowDone;
        return null;
      }
      return baseProvider.getSuggestions(lines, line, col, options);
    },
    applyCompletion(lines, line, col, item, prefix) {
      return baseProvider.applyCompletion(lines, line, col, item, prefix);
    },
    shouldTriggerFileCompletion(lines, line, col) {
      if (blockTrigger) return false;
      return baseProvider.shouldTriggerFileCompletion?.(lines, line, col) ?? true;
    },
  };
  customEditor.setAutocompleteProvider(slowProvider);
  try {
    // Trigger an in-flight async autocomplete on "@slow" (20ms debounce + pending promise).
    editor.setText("");
    for (const ch of "@slow") editor.handleInput(ch);
    await new Promise(resolve => setTimeout(resolve, 35));
    assert.ok(slowStarted);

    // Type " /rev" to open preview, arrow Down to code-review, press Tab while @slow is still pending.
    for (const ch of " /rev") editor.handleInput(ch);
    await setImmediate();
    assert.match(screen(), /\/skill:code-review/);
    editor.handleInput("\x1b[B");
    editor.handleInput("\t");
    // Wait past any 0ms macrotask before releasing the slow in-flight task.
    await new Promise(resolve => setTimeout(resolve, 15));
    releaseSlow();
    await new Promise(resolve => setTimeout(resolve, 15));
    assert.equal(editor.getText(), "@slow /skill:code-review ");

    // If an outer provider blocks shouldTriggerFileCompletion synchronously, preview dismisses immediately.
    blockTrigger = true;
    await type("Use /rev");
    assert.ok(editor.render(76).length > 3);
    editor.handleInput("\t");
    assert.equal(editor.render(76).length, 3);
  } finally {
    releaseSlow();
    customEditor.setAutocompleteProvider(baseProvider);
  }
});

test("history navigation, undo, and multi-chunk bracketed pastes do not trigger preview", async () => {
  editor.addToHistory?.("Earlier prompt");
  editor.addToHistory?.("Use /commit");
  editor.setText("");
  editor.handleInput("\x1b[A"); // Up arrow recalls "Use /commit"
  await setImmediate();
  assert.equal(editor.getText(), "Use /commit");
  assert.ok(!screen().includes("/skill:commit"));
  editor.handleInput("\x1b[A"); // Up arrow keeps navigating history, not hijacked by preview
  await setImmediate();
  assert.equal(editor.getText(), "Earlier prompt");

  // Undo back into a slash token does not open preview.
  await type("Use /comm ");
  assert.ok(!screen().includes("/skill:commit"));
  editor.handleInput("\x1f"); // Ctrl+_ undo
  await setImmediate();
  assert.equal(editor.getText(), "Use /comm");
  assert.ok(!screen().includes("/skill:commit"));

  // Multi-chunk bracketed paste ending with a slash token does not open preview.
  editor.setText("");
  editor.handleInput("\x1b[200~Use /com");
  editor.handleInput("mit\x1b[201~");
  await setImmediate();
  assert.equal(editor.getText(), "Use /commit");
  assert.ok(!screen().includes("/skill:commit"));
});

test("exact /skill:<name> stays open when longer sibling skills match, and closes when unique", async () => {
  const path = writeSkill("review-pr");
  extraCommands = [{
    name: "skill:review-pr", source: "skill", description: "Try review-pr",
    sourceInfo: { path, source: "local", origin: "top-level", scope: "user" },
  }];
  try {
    await type("Use /skill:review");
    assert.match(screen(), /\/skill:review-pr/);
    await type("Use /skill:commit");
    assert.ok(!screen().includes("/skill:commit\n"));
    assert.equal(editor.render(76).length, 3); // top border, 1 body line, bottom border (no preview)
  } finally {
    extraCommands = [];
    rmSync(join(agentDir, "skills", "review-pr"), { recursive: true, force: true });
  }
});

test("paddingX aligns highlights and preview rows, and mouse interacts with or dismisses preview", async () => {
  editor.setPaddingX?.(2);
  try {
    await type("Use /skill:commit /rev");
    const rows = editor.render(48);
    assert.ok(rows.length > 3);
    assert.ok(rows.every(row => visibleWidth(row) === 48));
    // Preview rows respect paddingX = 2.
    assert.ok(stripTerminalSequences(rows[3]!).startsWith("  "));
    assert.ok(rows[1]!.includes("\x1b[36m/skill:commit\x1b[39m"));

    // Wheel scrolls preview selection; click applies the clicked item.
    const mouse = (editor as unknown as CustomEditor).handleMouse.bind(editor);
    const wheelEvent: TuiMouseEvent = {
      type: "wheel", button: "none", x: 6, y: 3, screenX: 6, screenY: 3, width: 48, height: rows.length,
      wheelDelta: 1, shift: false, alt: false, ctrl: false,
    };
    const wheelResult = mouse(wheelEvent);
    assert.equal(wheelResult?.handled, true);

    const pressPreview: TuiMouseEvent = {
      type: "press", button: "left", x: 6, y: 4, screenX: 6, screenY: 4, width: 48, height: rows.length,
      shift: false, alt: false, ctrl: false,
    };
    const clickPreview: TuiMouseEvent = { ...pressPreview, type: "click" };
    assert.equal(mouse(pressPreview)?.handled, true);
    assert.equal(mouse(clickPreview)?.handled, true);
    await setImmediate();
    assert.match(editor.getText(), /^Use \/skill:commit \/skill:(?:code-review|review) $/);

    // Pressing mouse outside preview dismisses it and requests render.
    await type("Use /comm");
    assert.ok(editor.render(48).length > 3);
    const rendersBefore = renderCount;
    mouse({
      type: "press", button: "left", x: 4, y: 1, screenX: 4, screenY: 1, width: 48, height: 6,
      shift: false, alt: false, ctrl: false,
    });
    assert.ok(renderCount > rendersBefore);
    assert.equal(editor.render(48).length, 3);
  } finally {
    editor.setPaddingX?.(0);
  }
});

test("resources_discover skills/templates, reload updates, and repeated session_start idempotency", async () => {
  // Simulate 0 skills at session_start, then skills + templates added afterward (like resources_discover).
  includeBaseSkills = false;
  extraCommands = [];
  try {
    await start();
    const providersBefore = addProviderCalls;
    const editorsBefore = setEditorCalls;
    // Re-emitting session_start on the same UI context must not stack duplicate wrappers.
    await runner.emit({ type: "session_start", reason: "reload" });
    assert.equal(addProviderCalls, providersBefore);
    assert.equal(setEditorCalls, editorsBefore);

    const dynPath = writeSkill("discovered", "Body of discovered.");
    extraCommands = [
      {
        name: "skill:discovered", source: "skill", description: "Discovered later",
        sourceInfo: { path: dynPath, source: "extension:demo", origin: "top-level", scope: "temporary" },
      },
      {
        name: "dyn-template", source: "prompt",
        sourceInfo: { path: "dyn-template.md", source: "extension:demo", origin: "top-level", scope: "temporary" },
      },
    ];
    await type("Use /disc");
    assert.match(screen(), /\/skill:discovered/);
    editor.handleInput("\t");
    await setImmediate();
    assert.equal(editor.getText(), "Use /skill:discovered ");

    const expanded = await runner.emitInput("Run /skill:discovered", undefined, "interactive");
    assert.equal(expanded.action, "transform");
    assert.match(expanded.text, /Body of discovered\./);

    // Disk edit picked up on next invocation without restart.
    writeSkill("discovered", "Updated body of discovered.");
    const updated = await runner.emitInput("Run /skill:discovered", undefined, "interactive");
    assert.equal(updated.action, "transform");
    assert.match(updated.text, /Updated body of discovered\./);

    // Discovered prompt template stays literal.
    assert.deepEqual(
      await runner.emitInput("/dyn-template /skill:discovered", undefined, "interactive"),
      { action: "continue" },
    );
  } finally {
    includeBaseSkills = true;
    extraCommands = [];
    rmSync(join(agentDir, "skills", "discovered"), { recursive: true, force: true });
    await start();
  }
});

test("color follows the exact span across wraps and the cursor, leaving code and borders alone", () => {
  const call = "/skill:commit";
  Object.assign(editor, { focused: true });
  editor.setText("汉字 🙂 " + call + "\n`" + call + "`");
  for (let i = 0; i < 1 + call.length + 2 + 4; i++) editor.handleInput("\x1b[D");
  const rows = editor.render(11);
  assert.equal(rows.filter(row => row.includes(CURSOR_MARKER)).length, 1);
  assert.ok(rows.every(row => visibleWidth(row) === 11));
  const styled = rows.flatMap(row => [...row.matchAll(/\x1b\[36m(.*?)\x1b\[39m/g)].map(m => m[1]));
  assert.equal(styled.join(""), call);
  assert.ok(styled.length >= 3);
  assert.ok(!rows[0]?.includes("\x1b[36m") && !rows.at(-1)?.includes("\x1b[36m"));
});

test("scrolling past identical names in code does not shift the highlighted range", () => {
  const call = "/skill:commit";
  editor.setText([`\`${call}\``, "two", "three", call, "```", call, "```", "end"].join("\n"));
  const rows = editor.render(42);
  assert.equal(rows.filter(row => row.includes("\x1b[36m")).length, 1);
  assert.ok(rows[1]?.includes("\x1b[36m" + call));
});

test("a pre-existing editor keeps its render method and receives the Tab provider", async () => {
  const existing = new Editor(tui, theme);
  const render = existing.render;
  try {
    await start(existing);
    assert.equal(editor, existing);
    assert.equal(editor.render, render);
    editor.setText("use /comm");
    editor.handleInput("\t");
    await setImmediate();
    assert.equal(editor.getText(), "use /skill:commit ");
  } finally {
    await start();
  }
});

test("RPC and print expand new input without rescanning restored history, and respect untrimmed prompt templates", async () => {
  try {
    for (const mode of ["rpc", "print"] as const) {
      runner.setUIContext(undefined, mode);
      await runner.emit({ type: "session_start", reason: "resume" });
      const history = [
        { role: "user" as const, content: "Old /commit", timestamp: 1 },
        { role: "user" as const, content: [{ type: "text" as const, text: "Log" },
          { type: "text" as const, text: "Old /skill:commit" }], timestamp: 2 },
      ];
      assert.deepEqual(await runner.emitContext(history), history);
      const result = await runner.emitInput("Do /skill:Tool_A.v2:check", undefined, mode === "rpc" ? "rpc" : "interactive");
      assert.equal(result.action, "transform");
      assert.match(result.text, /Body of Tool_A\.v2:check/);
      // Untrimmed leading space does not trigger Pi's prompt template expansion, so inline skill still expands.
      const untrimmed = await runner.emitInput("  /summary /skill:commit", undefined, mode === "rpc" ? "rpc" : "interactive");
      assert.equal(untrimmed.action, "transform");
      assert.match(untrimmed.text, /Body of commit\./);
      assert.deepEqual(await runner.emitInput("Do /skill:commit", undefined, "extension"), { action: "continue" });
    }
    assert.deepEqual(failures, []);
  } finally {
    await start();
  }
});

test("hiding skill commands live suppresses discovery without reload, while manual calls still expand", async () => {
  try {
    settingsManager.setEnableSkillCommands(false);
    await type("Use /comm");
    assert.ok(!screen().includes("/skill:commit"));
    const result = await runner.emitInput("Use /skill:commit", undefined, "interactive");
    assert.equal(result.action, "transform");
    settingsManager.setEnableSkillCommands(true);
    await type("Use /comm");
    assert.match(screen(), /\/skill:commit/);
  } finally {
    settingsManager.setEnableSkillCommands(true);
  }
});

test("read failure stops the entire batch and preserves a newer draft", async () => {
  const commitPath = join(agentDir, "skills", "commit", "SKILL.md");
  const original = readFileSync(commitPath, "utf8");
  try {
    const text = "/skill:review then /skill:commit";
    rmSync(commitPath);
    editor.setText("My new draft");
    assert.equal((await runner.emitInput(text, undefined, "interactive")).action, "handled");
    assert.equal(editor.getText(), "My new draft");
    assert.match(notices.at(-1) ?? "", /commit/);
    editor.setText("");
    assert.equal((await runner.emitInput(text, undefined, "interactive")).action, "handled");
    assert.equal(editor.getText(), text);
  } finally {
    writeFileSync(commitPath, original);
  }
});
