import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  stripFrontmatter, type ExtensionAPI, type ExtensionUIContext, type SlashCommandInfo,
} from "@earendil-works/pi-coding-agent";
import type { AutocompleteItem } from "@earendil-works/pi-tui";
import { installEditor, type Catalog } from "./editor.ts";
import { scan, type ScanCommands } from "./mentions.ts";

// Built-in interactive commands that accept space-separated arguments in Pi.
const BUILTIN_SPACE_COMMANDS = new Set([
  "model", "thinking", "export", "import", "bug", "name", "login", "compact",
]);

const MAX_PASTES = 32;

function skillBlock(name: string, command: SlashCommandInfo) {
  const path = command.sourceInfo.path;
  const body = stripFrontmatter(readFileSync(path, "utf8")).trim();
  return `<skill name="${name}" location="${path}">\nReferences are relative to ${dirname(path)}.\n\n${body}\n</skill>`;
}

function commandSignature(list: readonly SlashCommandInfo[]) {
  return list.map(c => `${c.source}\0${c.name}\0${c.description ?? ""}\0${c.sourceInfo.path}`).join("\n");
}

export default function skillMentions(pi: ExtensionAPI) {
  const own = new WeakSet<AutocompleteItem>();
  let signature: string | undefined;
  let cached: (Catalog & { inputCommands: ScanCommands }) | undefined;

  function catalog() {
    const list = pi.getCommands();
    const nextSignature = commandSignature(list);
    if (cached && nextSignature === signature) return cached;
    signature = nextSignature;
    const skills = new Map<string, SlashCommandInfo>();
    const extensionCommands = new Set<string>();
    const promptCommands = new Set<string>();
    for (const command of list) {
      if (command.source === "skill") skills.set(command.name.slice("skill:".length), command);
      else if (command.source === "prompt") promptCommands.add(command.name);
      else extensionCommands.add(command.name);
    }
    const items: AutocompleteItem[] = Array.from(skills, ([name, skill]) => {
      const item: AutocompleteItem = {
        value: name,
        label: "/" + skill.name,
        description: skill.description,
      };
      own.add(item);
      return item;
    });
    const editorCommands: ScanCommands = {
      space: new Set([...BUILTIN_SPACE_COMMANDS, ...extensionCommands]),
      whitespace: promptCommands,
      bash: true,
      trimLeading: true,
    };
    const inputCommands: ScanCommands = {
      space: extensionCommands,
      whitespace: promptCommands,
      bash: false,
      trimLeading: false,
    };
    cached = { skills, items, own, editorCommands, inputCommands };
    return cached;
  }

  // Compaction can queue multiple submissions before any input hook runs.
  const pastes: { visible: string; expanded: string }[] = [];
  let installedUI: ExtensionUIContext | undefined;

  function recordPaste(snapshot: { visible: string; expanded: string }) {
    pastes.push(snapshot);
    if (pastes.length > MAX_PASTES) pastes.shift();
    return () => {
      const index = pastes.lastIndexOf(snapshot);
      if (index >= 0) pastes.splice(index, 1);
    };
  }

  function consumePaste(text: string) {
    const exact = pastes.findIndex(p => p.expanded === text);
    if (exact >= 0) return pastes.splice(exact, 1)[0]!.visible;
    // An earlier input hook (such as pi-subagents stripping "@main ") can trim a leading
    // prefix along with leading whitespace from inside the expanded paste.
    for (let i = 0; i < pastes.length; i++) {
      const p = pastes[i]!;
      if (text.length < p.expanded.length && p.expanded.endsWith(text)) {
        const stripped = p.expanded.slice(0, p.expanded.length - text.length);
        if (p.visible.startsWith(stripped)) {
          pastes.splice(i, 1);
          return p.visible.slice(stripped.length);
        }
        const head = stripped.trimEnd();
        if (head.length < stripped.length && p.visible.startsWith(head)) {
          const rest = p.visible.slice(head.length);
          if (/^\s+/.test(rest)) {
            pastes.splice(i, 1);
            return rest.trimStart();
          }
        }
      }
    }
    return text;
  }

  pi.on("session_start", (_event, ctx) => {
    pastes.length = 0;
    signature = undefined;
    cached = undefined;
    if (ctx.mode === "tui" && ctx.ui !== installedUI) {
      installedUI = ctx.ui;
      installEditor(
        ctx.ui,
        catalog,
        () => pi.getSettings().enableSkillCommands !== false,
        recordPaste,
      );
    }
  });

  pi.on("input", (event, ctx) => {
    if (event.source === "extension") return;
    const { skills, inputCommands } = catalog();
    if (!skills.size) return;
    const { text } = event;
    const visible = event.source === "interactive" ? consumePaste(text) : text;
    const selected = new Map<string, SlashCommandInfo>();
    for (const { explicit, name } of scan(visible, inputCommands)) {
      const skill = explicit && skills.get(name);
      if (skill) selected.set(name, skill);
    }
    if (!selected.size) {
      // Pi expands a leading /skill:<name> after input hooks, even if a paste hid it.
      const pastedLeading = /^\/skill:([^ ]+)(?: |$)/.exec(text)?.[1];
      if (visible !== text && pastedLeading && skills.has(pastedLeading)) {
        return { action: "transform", text: " " + text };
      }
      return;
    }
    // Pi splits a native command only at a literal space.
    const leading = /^\/skill:([^ ]+)(?: |$)/.exec(text)?.[1];
    if (selected.size === 1 && leading && selected.has(leading) && visible.startsWith("/skill:")) return;

    try {
      const blocks = Array.from(selected, ([name, command]) => skillBlock(name, command));
      return { action: "transform", text: blocks.join("\n") + "\n\n" + text };
    } catch (error) {
      // Pi continues with the original prompt if an input hook throws.
      const message = `Could not load the selected skills: ${String(error)}`;
      if (ctx.hasUI) ctx.ui.notify(message, "error");
      else console.error(message);
      if (ctx.mode === "tui" && !ctx.ui.getEditorText()) ctx.ui.setEditorText(text);
      return { action: "handled" };
    }
  });
}
