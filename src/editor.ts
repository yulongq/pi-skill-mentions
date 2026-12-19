import { existsSync } from "node:fs";
import { CustomEditor, type ExtensionUIContext, type SlashCommandInfo } from "@earendil-works/pi-coding-agent";
import {
  fuzzyFilter, matchesKey, SelectList, visibleWidth,
  type AutocompleteItem, type AutocompleteProvider, type EditorComponent, type TuiMouseEvent,
} from "@earendil-works/pi-tui";
import { highlights } from "./highlight.ts";
import { scan, type Mention, type ScanCommands } from "./mentions.ts";

export interface Catalog {
  skills: ReadonlyMap<string, SlashCommandInfo>;
  items: AutocompleteItem[];
  own: WeakSet<AutocompleteItem>;
  editorCommands: ScanCommands;
}

const SLASH_COMMAND_SELECT_LIST_LAYOUT = {
  minPrimaryColumnWidth: 12,
  maxPrimaryColumnWidth: 32,
};

function offset(lines: string[], line: number, col: number) {
  for (let i = 0; i < line; i++) col += (lines[i]?.length ?? 0) + 1;
  return col;
}

function bypassesInputHook(visible: string, spaceCommands?: ReadonlySet<string>) {
  if (visible.startsWith("!")) return true;
  if (!visible.startsWith("/")) return false;
  const space = visible.indexOf(" ");
  const command = space < 0 ? visible.slice(1) : visible.slice(1, space);
  return !!spaceCommands?.has(command);
}

interface CursorAwareEditor extends EditorComponent {
  getLines?: () => string[];
  getCursor?: () => { line: number; col: number };
}

function stripBackslashBeforeCursor(
  rawVisible: string,
  rawExpanded: string,
  lines: string[],
  line: number,
  col: number,
) {
  const at = offset(lines, line, col) - 1;
  if (at < 0 || rawVisible[at] !== "\\") return;
  const before = rawVisible.slice(0, at);
  const after = rawVisible.slice(at + 1);
  const visible = (before + after).trim();
  if (!after.includes("[paste #") && rawExpanded.endsWith("\\" + after)) {
    const expanded = (rawExpanded.slice(0, rawExpanded.length - after.length - 1) + after).trim();
    return { visible, expanded };
  }
  if (!before.includes("[paste #") && rawExpanded[at] === "\\") {
    const expanded = (rawExpanded.slice(0, at) + rawExpanded.slice(at + 1)).trim();
    return { visible, expanded };
  }
  return;
}

export function installEditor(
  ui: ExtensionUIContext,
  getCatalog: () => Catalog,
  showSuggestions: () => boolean,
  capture: (snapshot: { visible: string; expanded: string }) => () => void,
) {
  let draft = "";
  let parsedCatalog: Catalog | undefined;
  let mentions: Mention[] = [];
  let paint: ReturnType<typeof highlights> | undefined;

  function parse(text: string, catalog: Catalog) {
    if (text !== draft || catalog !== parsedCatalog) {
      draft = text;
      parsedCatalog = catalog;
      mentions = scan(text, catalog.editorCommands);
      const calls = mentions.filter(m => m.explicit && catalog.skills.has(m.name));
      paint = calls.length ? highlights(text, calls) : undefined;
    }
    return mentions;
  }

  function fragment(lines: string[], line: number, col: number, catalog: Catalog) {
    if (!showSuggestions() || !catalog.skills.size) return;
    const text = lines.join("\n");
    const cursor = offset(lines, line, col);
    const match = parse(text, catalog).find(m => m.start < cursor && cursor <= m.rawEnd);
    if (!match) return;
    // Pi already matches bare skill names in the first-line command menu.
    if (line === 0 && !text.slice(0, match.start).trim()) return;
    const prefix = text.slice(match.start, cursor);
    const tokenEnd = cursor > match.end ? match.rawEnd : match.end;
    return { prefix, suffix: tokenEnd - cursor };
  }

  function choices(prefix: string, catalog: Catalog) {
    const query = prefix.slice(1).replace(/^skill:/, "");
    const matches = fuzzyFilter(catalog.items, query, item => item.value);
    if (!matches.length) return;
    // A real absolute path such as /usr wins over a fuzzy match like user-review.
    if (query && !prefix.startsWith("/skill:") && existsSync(prefix)) return;
    return { prefix, items: matches };
  }

  const previous = ui.getEditorComponent();
  let preview: { list: SelectList; prefix: string } | undefined;
  let confirming = false;
  let blockedConfirm = false;
  let tabQueried = false;
  let onConfirmSubmit: (() => void) | undefined;
  let native: AutocompleteProvider;
  ui.addAutocompleteProvider(current => {
    native = current;
    return {
      async getSuggestions(lines, line, col, options) {
        if (options.force && preview) {
          const pending = preview;
          preview = undefined;
          const selected = pending.list.getSelectedItem();
          if (selected) return { prefix: pending.prefix, items: [selected] };
        }
        const catalog = getCatalog();
        const match = fragment(lines, line, col, catalog);
        if (match) {
          const result = choices(match.prefix, catalog);
          if (result) return result;
        }
        return current.getSuggestions(lines, line, col, options);
      },
      applyCompletion(lines, line, col, item, prefix) {
        preview = undefined;
        const catalog = getCatalog();
        const isOwn = catalog.own.has(item);
        // Enter submits a bare skill search as written. Explicit /skill: prefixes and
        // ordinary commands/paths keep Pi's native Enter behavior.
        if (confirming && !prefix.startsWith("/skill:")
            && (isOwn || (item.value.startsWith("skill:") && prefix.startsWith("/")))) {
          blockedConfirm = isOwn;
          return { lines, cursorLine: line, cursorCol: col };
        }
        if (!isOwn) {
          // CombinedAutocompleteProvider treats line-start "/word" as a slash command
          // even on line > 0, doubling the leading "/" on absolute paths (including quoted ones).
          if (line > 0 && prefix.startsWith("/") && !prefix.slice(1).includes("/")
              && (item.value.startsWith("/") || item.value.startsWith('"' + "/"))) {
            const original = lines[line] ?? "";
            const before = original.slice(0, col - prefix.length);
            if (!before.trim()) {
              const after = original.slice(col);
              const isDirectory = item.label.endsWith("/");
              const hasTrailingQuote = item.value.endsWith('"');
              const adjustedAfter = hasTrailingQuote && after.startsWith('"') ? after.slice(1) : after;
              const cursorOffset = isDirectory && hasTrailingQuote ? item.value.length - 1 : item.value.length;
              const next = [...lines];
              next[line] = before + item.value + adjustedAfter;
              return { lines: next, cursorLine: line, cursorCol: before.length + cursorOffset };
            }
          }
          return current.applyCompletion(lines, line, col, item, prefix);
        }
        const original = lines[line] ?? "";
        const start = col - prefix.length;
        const suffix = fragment(lines, line, col, catalog)?.suffix ?? 0;
        const rest = original.slice(col + suffix);
        const replacement = item.label + (rest ? "" : " ");
        const next = [...lines];
        next[line] = original.slice(0, start) + replacement + rest;
        return { lines: next, cursorLine: line, cursorCol: start + replacement.length };
      },
      shouldTriggerFileCompletion(lines, line, col) {
        tabQueried = true;
        if (preview) return true;
        const catalog = getCatalog();
        if (fragment(lines, line, col, catalog)) return true;
        // CombinedAutocompleteProvider suppresses Tab on lines starting with "/", which only applies to line 0.
        if (line > 0 && /^\s*\/\S*$/.test((lines[line] ?? "").slice(0, col))) return true;
        return current.shouldTriggerFileCompletion?.(lines, line, col) ?? true;
      },
    };
  });

  ui.setEditorComponent((tui, theme, keys) => {
    class SkillEditor extends CustomEditor {
      private bottom = "";
      private bodyRowCount = 1;
      private previewRowCount = 0;
      private pasting = false;
      private request?: AbortController;

      protected override confirmAutocomplete() {
        confirming = true;
        blockedConfirm = false;
        try {
          const result = super.confirmAutocomplete();
          if (blockedConfirm) return "none";
          if (result === "submit") onConfirmSubmit?.();
          return result;
        } finally {
          confirming = false;
          blockedConfirm = false;
        }
      }

      override get capturesViewportInput() {
        return !!preview || super.capturesViewportInput;
      }

      override setText(text: string) {
        this.dismiss();
        super.setText(text);
      }

      override insertTextAtCursor(text: string) {
        this.dismiss();
        super.insertTextAtCursor(text);
      }

      private layoutMetrics(width: number) {
        const paddingX = Math.min(this.getPaddingX(), Math.max(0, Math.floor((width - 1) / 2)));
        return { paddingX, contentWidth: Math.max(1, width - paddingX * 2) };
      }

      override handleMouse(event: TuiMouseEvent) {
        if (preview && !this.isShowingAutocomplete()) {
          const previewStartRow = this.bodyRowCount + 2;
          if (event.y >= previewStartRow && event.y < previewStartRow + this.previewRowCount) {
            const { paddingX, contentWidth } = this.layoutMetrics(event.width);
            const result = preview.list.handleMouse({
              ...event,
              x: event.x - paddingX,
              y: event.y - previewStartRow,
              width: contentWidth,
              height: this.previewRowCount,
            });
            return result ? { ...result, focus: true } : undefined;
          }
          if (event.type === "press" || event.type === "click") {
            this.dismiss();
            tui.requestRender();
          }
        }
        return super.handleMouse(event);
      }

      private dismiss() {
        this.request?.abort();
        preview = undefined;
        this.previewRowCount = 0;
      }

      private triggerTabPreview(data: string) {
        tabQueried = false;
        super.handleInput(data);
        // Editor calls shouldTriggerFileCompletion synchronously on force Tab; if an
        // outer provider blocked it before reaching us, clear the stale preview now.
        if (!tabQueried) {
          this.dismiss();
          tui.requestRender();
        }
      }

      // Pi reserves the slash trigger for commands. Preview the stacked
      // provider here and let Pi handle the real Tab, including its undo step.
      private async suggest() {
        const lines = this.getLines();
        const { line, col } = this.getCursor();
        const catalog = getCatalog();
        const match = fragment(lines, line, col, catalog);
        const beforeCursor = (lines[line] ?? "").slice(0, col);
        const inlinePath = !match && (
          /\s\/[^\s]+\/\S*$/.test(beforeCursor)
          || (line > 0 && /^\s*\/[^\s]+\/\S*$/.test(beforeCursor))
        );
        if (!match && !inlinePath) return;
        const skillResult = match ? choices(match.prefix, catalog) : undefined;
        if (match?.prefix.startsWith("/skill:")
            && catalog.skills.has(match.prefix.slice("/skill:".length))
            && (skillResult?.items.length ?? 0) <= 1) {
          return;
        }
        const controller = new AbortController();
        this.request = controller;
        const force = line > 0 && beforeCursor.trimStart().startsWith("/");
        const result = skillResult ??
          await native.getSuggestions(lines, line, col, { signal: controller.signal, ...(force && { force: true }) });
        if (!result?.items.length || controller.signal.aborted || this.isShowingAutocomplete()) return;
        if (this.getText() !== lines.join("\n")) return;
        const current = this.getCursor();
        if (current.line !== line || current.col !== col) return;
        const list = new SelectList(
          result.items,
          this.getAutocompleteMaxVisible(),
          theme.selectList,
          result.prefix.startsWith("/") ? SLASH_COMMAND_SELECT_LIST_LAYOUT : undefined,
        );
        list.onSelect = () => {
          if (preview?.list !== list) return;
          if (keys.matches("\t", "tui.input.tab")) this.triggerTabPreview("\t");
          else {
            this.dismiss();
            tui.requestRender();
          }
        };
        preview = { prefix: result.prefix, list };
        tui.requestRender();
      }

      override handleInput(data: string) {
        const wasPasting = this.pasting;
        if (data.includes("\x1b[200~")) this.pasting = true;
        const endedPaste = this.pasting && data.includes("\x1b[201~");
        if (endedPaste) this.pasting = false;
        const isPaste = wasPasting || this.pasting || endedPaste;

        if (!isPaste && preview && !this.isShowingAutocomplete()) {
          if (keys.matches(data, "tui.select.cancel")) {
            this.dismiss();
            return;
          }
          if (keys.matches(data, "tui.select.up") || keys.matches(data, "tui.select.down")
              || keys.matches(data, "tui.select.pageUp") || keys.matches(data, "tui.select.pageDown")) {
            preview.list.handleInput(data);
            return;
          }
          if (keys.matches(data, "tui.input.tab")) {
            this.triggerTabPreview(data);
            return;
          }
        }
        this.dismiss();
        const before = this.getText();
        const skipSuggest = isPaste
          || keys.matches(data, "tui.editor.undo")
          || keys.matches(data, "tui.editor.historyPrevious")
          || keys.matches(data, "tui.editor.historyNext")
          || keys.matches(data, "tui.editor.cursorUp")
          || keys.matches(data, "tui.editor.cursorDown")
          || keys.matches(data, "tui.editor.yank")
          || keys.matches(data, "tui.editor.yankPop");
        super.handleInput(data);
        if (!skipSuggest && before !== this.getText()) {
          this.suggest().catch(error => ui.notify(String(error), "error"));
        }
      }

      protected override renderBottomBorder(width: number, hidden: number) {
        this.bottom = super.renderBottomBorder(width, hidden);
        return this.bottom;
      }

      override render(width: number) {
        const rows = super.render(width);
        const catalog = getCatalog();
        parse(this.getText(), catalog);
        const end = rows.lastIndexOf(this.bottom);
        this.bodyRowCount = end > 0 ? end - 1 : 1;
        if (paint && end > 1) {
          const { line, col } = this.getCursor();
          const body = rows.slice(1, end);
          const cursor = offset(this.getLines(), line, col);
          rows.splice(1, body.length, ...paint(body, cursor, theme.selectList.selectedText));
        }
        this.previewRowCount = 0;
        if (preview && !this.isShowingAutocomplete()) {
          const { paddingX, contentWidth } = this.layoutMetrics(width);
          const left = " ".repeat(paddingX);
          const listRows = preview.list.render(contentWidth);
          this.previewRowCount = listRows.length;
          for (const row of listRows) {
            const pad = " ".repeat(Math.max(0, contentWidth - visibleWidth(row)));
            rows.push(`${left}${row}${pad}${left}`);
          }
        }
        return rows;
      }
    }

    const editor: CursorAwareEditor = previous?.(tui, theme, keys) ??
      new SkillEditor(tui, theme, keys, { embedWorkingStatus: true });
    const handleInput = editor.handleInput.bind(editor);
    editor.handleInput = data => {
      let undoCapture: (() => void) | undefined;
      const captureIfNeeded = (snapshot: { visible: string; expanded: string } | undefined) => {
        if (snapshot && snapshot.expanded !== snapshot.visible && snapshot.expanded.includes("/skill:")
            && !bypassesInputHook(snapshot.visible, getCatalog().editorCommands.space)) {
          undoCapture = capture(snapshot);
        }
      };
      const isDirectSubmit = keys.matches(data, "tui.input.submit") || keys.matches(data, "app.message.followUp");
      const isBackslashSubmit = !isDirectSubmit
        && matchesKey(data, "enter")
        && keys.getKeys("tui.input.submit").some(k => k === "shift+enter" || k === "shift+return");
      if (isDirectSubmit || isBackslashSubmit) {
        const rawVisible = editor.getText();
        const rawExpanded = editor.getExpandedText?.();
        let snapshot: { visible: string; expanded: string } | undefined;
        if (rawExpanded && rawExpanded !== rawVisible && rawExpanded.includes("/skill:")) {
          if (isBackslashSubmit && editor.getLines && editor.getCursor) {
            const { line, col } = editor.getCursor();
            snapshot = stripBackslashBeforeCursor(rawVisible, rawExpanded, editor.getLines(), line, col);
          } else if (isDirectSubmit) {
            snapshot = { visible: rawVisible.trim(), expanded: rawExpanded.trim() };
          }
        }
        captureIfNeeded(snapshot);
      }
      onConfirmSubmit = () => {
        undoCapture?.();
        undoCapture = undefined;
        const visible = editor.getText().trim();
        const expanded = editor.getExpandedText?.().trim();
        if (expanded) captureIfNeeded({ visible, expanded });
      };
      try {
        handleInput(data);
      } finally {
        onConfirmSubmit = undefined;
      }
      // Roll back the captured snapshot when the key did not actually submit.
      if (undoCapture && editor.getText()) undoCapture();
    };
    return editor;
  });
}
