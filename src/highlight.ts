import { CURSOR_MARKER, renderFakeCursor } from "@earendil-works/pi-tui";
import type { Mention } from "./mentions.ts";

const [cursorStart = "", cursorEnd = ""] = renderFakeCursor(" ").split(" ");
const focusedCursor = CURSOR_MARKER + cursorStart;

function isSpace(str: string, i: number): boolean {
  const code = str.charCodeAt(i);
  if (code === 32 || (code >= 9 && code <= 13)) return true;
  return code > 127 && /\s/.test(str.charAt(i));
}

function ansiLength(str: string, pos: number): number {
  const next = str.charCodeAt(pos + 1);
  if (next === 0x5b) {
    for (let j = pos + 2; j < str.length; j++) {
      const c = str.charCodeAt(j);
      if (c >= 0x40 && c <= 0x7e) return j + 1 - pos;
      if (c < 0x20 || c > 0x3f) return 0;
    }
    return 0;
  }
  if (next === 0x5d || next === 0x5f) {
    for (let j = pos + 2; j < str.length; j++) {
      const c = str.charCodeAt(j);
      if (c === 0x07) return j + 1 - pos;
      if (c === 0x1b && str.charCodeAt(j + 1) === 0x5c) return j + 2 - pos;
    }
    return 0;
  }
  return 0;
}

function countVisible(str: string): number {
  let count = 0;
  for (let i = 0; i < str.length; ) {
    if (str.charCodeAt(i) === 0x1b) {
      const len = ansiLength(str, i);
      if (len > 0) {
        i += len;
        continue;
      }
    }
    if (!isSpace(str, i)) count++;
    i++;
  }
  return count;
}

// Pi wraps and pads rows but preserves the order of non-whitespace characters.
// Anchor them at the cursor so identical occurrences above a scrolled viewport
// cannot shift the highlights. The offsets are UTF-16, just like Pi's cursor.
export function highlights(
  text: string,
  mentions: Mention[],
): (rows: string[], cursor: number, style: (part: string) => string) => string[] {
  if (!mentions.length) return rows => rows;

  const offsets = new Uint32Array(text.length + 1);
  let count = 0;
  for (let i = 0; i < text.length; ) {
    if (text.charCodeAt(i) === 0x1b) {
      const len = ansiLength(text, i);
      if (len > 0) {
        for (let k = 1; k <= len; k++) offsets[i + k] = count;
        i += len;
        continue;
      }
    }
    if (!isSpace(text, i)) count++;
    offsets[++i] = count;
  }

  const active = new Uint8Array(count);
  for (const mention of mentions) {
    const from = Math.max(0, Math.min(text.length, mention.start));
    const to = Math.max(from, Math.min(text.length, mention.end));
    if (from < to) active.fill(1, offsets[from]!, offsets[to]!);
  }

  return (rows: string[], cursor: number, style: (part: string) => string) => {
    if (!cursorStart || !cursorEnd || !Number.isInteger(cursor) || cursor < 0 || cursor > text.length) {
      return rows;
    }
    const content = rows.join("\n");
    const focusedStart = content.indexOf(focusedCursor);
    const hasMarker = focusedStart >= 0;
    const start = hasMarker ? focusedStart + CURSOR_MARKER.length : content.indexOf(cursorStart);
    const end = start < 0 ? -1 : content.indexOf(cursorEnd, start + cursorStart.length);
    if (start < 0 || end < 0) return rows;
    const marker = hasMarker ? CURSOR_MARKER : "";
    const left = content.slice(0, hasMarker ? focusedStart : start);
    let offset = offsets[cursor]! - countVisible(left);
    if (offset < 0) return rows;

    function paint(part: string) {
      let output = "";
      let plain = 0;
      let styled = -1;
      let i = 0;
      while (i < part.length) {
        if (part.charCodeAt(i) === 0x1b) {
          const len = ansiLength(part, i);
          if (len > 0) {
            if (styled >= 0) {
              output += style(part.slice(styled, i));
              styled = -1;
              plain = i;
            }
            i += len;
            continue;
          }
        }
        const highlighted = !isSpace(part, i) && active[offset++] === 1;
        if (highlighted) {
          if (styled < 0) {
            if (plain < i) output += part.slice(plain, i);
            styled = i;
          }
        } else if (styled >= 0) {
          output += style(part.slice(styled, i));
          styled = -1;
          plain = i;
        }
        i++;
      }
      if (styled >= 0) return output + style(part.slice(styled));
      return plain === 0 ? part : output + part.slice(plain);
    }

    const cell = content.slice(start + cursorStart.length, end);
    const right = content.slice(end + cursorEnd.length);
    return (paint(left) + marker + renderFakeCursor(paint(cell)) + paint(right)).split("\n");
  };
}
