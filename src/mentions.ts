export interface Mention {
  start: number;
  end: number;
  rawEnd: number;
  name: string;
  explicit: boolean;
}

export interface ScanCommands {
  space?: ReadonlySet<string>;
  whitespace?: ReadonlySet<string>;
  bash?: boolean;
  trimLeading?: boolean;
}

// In chat, indentation alone doesn't start code. An open delimiter shields the
// rest of the draft while the user is still typing the closing delimiter.
const prose = new RegExp(
  [
    /^[ \t]*((?:>[ \t]*)*)(`{3,}(?=[^`\n]*(?:\n|$))|~{3,})[^\n]*/.source,
    /\\[\\`/]/.source,
    /(`+)/.source,
    /(?<!\]\()(?<=^|[\s\p{Ps}\p{Pi}"'，。！？、；：,;!?—…])\/([\p{L}\p{M}\p{N}_.:-]*)(?![\p{L}\p{M}\p{N}_.:/#%\\=@+-]|\?[\p{L}\p{M}\p{N}_=])/u.source,
  ].join("|"),
  "gmu",
);

function countQuotes(prefix: string): number {
  let depth = 0;
  for (let i = 0; i < prefix.length; i++) {
    if (prefix.charCodeAt(i) === 62) depth++;
  }
  return depth;
}

function isLeadingCommand(text: string, commands?: ReadonlySet<string> | ScanCommands): boolean {
  if (!commands) return false;
  if ("has" in commands) {
    const command = /^\s*\/(\S+)/.exec(text)?.[1];
    return Boolean(command && commands.has(command));
  }
  const target = commands.trimLeading ? text.trimStart() : text;
  if (commands.bash && target.startsWith("!")) return true;
  if (!target.startsWith("/")) return false;
  if (commands.space?.size) {
    const space = target.indexOf(" ");
    const cmd = space < 0 ? target.slice(1) : target.slice(1, space);
    if (commands.space.has(cmd)) return true;
  }
  if (commands.whitespace?.size) {
    const cmd = /^\/(\S+)/.exec(target)?.[1];
    if (cmd && commands.whitespace.has(cmd)) return true;
  }
  return false;
}

export function scan(text: string, commands?: ReadonlySet<string> | ScanCommands): Mention[] {
  if (!text.includes("/") || isLeadingCommand(text, commands)) return [];
  const mentions: Mention[] = [];
  let pos = 0;
  let fenceChar = 0;
  let fenceLen = 0;
  let fenceQuoteDepth = 0;
  let ticksLen = 0;

  while (pos < text.length) {
    if (fenceChar) {
      let quoteDepth = 0;
      let i = pos;
      while (i < text.length) {
        const ch = text.charCodeAt(i);
        if (ch === 32 || ch === 9) i++;
        else if (ch === 62) {
          quoteDepth++;
          i++;
        } else {
          break;
        }
      }
      if (fenceQuoteDepth > 0 && quoteDepth < fenceQuoteDepth) {
        fenceChar = 0;
        continue;
      }
      const nl = text.indexOf("\n", i);
      const lineEnd = nl < 0 ? text.length : nl;
      if (quoteDepth === fenceQuoteDepth && text.charCodeAt(i) === fenceChar) {
        let runEnd = i + 1;
        while (runEnd < lineEnd && text.charCodeAt(runEnd) === fenceChar) runEnd++;
        if (runEnd - i >= fenceLen) {
          let tail = runEnd;
          while (tail < lineEnd) {
            const c = text.charCodeAt(tail);
            if (c !== 32 && c !== 9 && c !== 13) break;
            tail++;
          }
          if (tail === lineEnd) fenceChar = 0;
        }
      }
      pos = nl < 0 ? text.length : nl + 1;
      continue;
    }

    if (ticksLen) {
      const nextTick = text.indexOf("`", pos);
      if (nextTick < 0) break;
      let runEnd = nextTick + 1;
      while (runEnd < text.length && text.charCodeAt(runEnd) === 96) runEnd++;
      pos = runEnd;
      if (runEnd - nextTick === ticksLen) ticksLen = 0;
      continue;
    }

    prose.lastIndex = pos;
    const match = prose.exec(text);
    if (!match) break;
    pos = prose.lastIndex;
    const [, quotes, delimiter, span, word] = match;
    if (delimiter) {
      fenceChar = delimiter.charCodeAt(0);
      fenceLen = delimiter.length;
      fenceQuoteDepth = countQuotes(quotes ?? "");
      if (text.charCodeAt(pos) === 10) pos++;
    } else if (span) {
      ticksLen = span.length;
    } else if (word !== undefined) {
      const explicit = word.startsWith("skill:");
      const prefix = explicit ? "skill:" : "";
      const name = word.slice(prefix.length).replace(/[.:]+$/, "");
      if (word.length > 0 && !explicit && !name) continue;
      mentions.push({
        start: match.index,
        end: match.index + 1 + prefix.length + name.length,
        rawEnd: match.index + 1 + word.length,
        name,
        explicit,
      });
    }
  }
  return mentions;
}
