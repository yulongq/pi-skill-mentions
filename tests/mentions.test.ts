import assert from "node:assert/strict";
import test from "node:test";
import { CURSOR_MARKER, Editor, renderFakeCursor, visibleWidth } from "@earendil-works/pi-tui";
import { highlights } from "../src/highlight.ts";
import { scan, type Mention } from "../src/mentions.ts";

const skills = new Set(["commit", "review", "Tool_A.v2:check", "中文", "cafe\u0301"]);

function calls(text: string) {
  return scan(text).filter(token => token.explicit && skills.has(token.name))
    .map(token => text.slice(token.start, token.end));
}

test("bare names, paths, routes, URIs, links, continuations and escapes do not invoke skills", () => {
  assert.deepEqual(calls(String.raw`先别跑 /commit。GET /review 200 https://host/skill:review
~/skill:commit ./skill:commit /skill:commit/file /skill:commit.md
[doc](/skill:review) \/skill:review \\/skill:review \\\/skill:review
file:/skill:commit C:/skill:commit host:/skill:commit PATH=/bin:/skill:commit
/skill:commit?x=1 /skill:commit?中文=1 /skill:commit?=1 /skill:commit#top
/skill:commit=1 /skill:commit@v2 /skill:commit+extra
使用/配置 请用/skill:commit`), []);
});

test("each occurrence carries its own offsets, including wide text, dashes, combining marks and indentation", () => {
  const text = `    先用（/skill:commit），再用“/skill:中文”——/skill:review…/skill:cafe\u0301?
("/skill:Tool_A.v2:check") '/skill:review' [paste #1 +12 lines] /skill:commit.`;
  assert.deepEqual(calls(text), [
    "/skill:commit", "/skill:中文", "/skill:review", "/skill:cafe\u0301",
    "/skill:Tool_A.v2:check", "/skill:review", "/skill:commit",
  ]);
  const tokens = scan("a /skill:commit. b /skill:commit");
  assert.deepEqual(tokens, [
    { start: 2, end: 15, rawEnd: 16, name: "commit", explicit: true },
    { start: 19, end: 32, rawEnd: 32, name: "commit", explicit: true },
  ]);
});

test("inline code spans handle multi-backticks, BOL spans, backslashes and multi-line closes", () => {
  assert.deepEqual(calls("`/skill:commit` /skill:review ``x ` /skill:commit``"), ["/skill:review"]);
  assert.deepEqual(calls("```/skill:commit``` /skill:review"), ["/skill:review"]);
  assert.deepEqual(calls("```code```\n/skill:review"), ["/skill:review"]);
  assert.deepEqual(calls("````code````\n/skill:review"), ["/skill:review"]);
  assert.deepEqual(calls("`\\` /skill:commit `C:\\` /skill:review ``foo\\`` /skill:中文"), [
    "/skill:commit", "/skill:review", "/skill:中文",
  ]);
  assert.deepEqual(calls("see ```foo\n``` /skill:commit"), ["/skill:commit"]);
  assert.deepEqual(calls("see `foo\n~~~ ` /skill:commit"), ["/skill:commit"]);
  assert.deepEqual(calls("\\` /skill:commit \\\\`/skill:review`"), ["/skill:commit"]);
  assert.deepEqual(calls("`open /skill:review"), []);
});

test("fenced code blocks track delimiter length, tildes, CRLF and blockquote depth", () => {
  const text = [
    "````js", "/skill:commit", "```", "/skill:commit", "````   ",
    "~~~a~~~", "/skill:commit", "~~~js", "/skill:commit", "~~~", "/skill:review",
  ].join("\r\n");
  assert.deepEqual(calls(text), ["/skill:review"]);
  assert.deepEqual(scan("   ```\n /com"), []);
  assert.deepEqual(calls("```\n> ```\n/skill:commit\n```"), []);
  assert.deepEqual(calls("> ```\n> /skill:commit\n> ```\n/skill:review"), ["/skill:review"]);
  assert.deepEqual(calls("> ```\n> /skill:commit\n\n/skill:review"), ["/skill:review"]);
});

test("fragments keep rawEnd through trailing dots/colons and skip punctuation-only tokens", () => {
  assert.deepEqual(scan("a / (/rev) /usr/ /review/path /.. /. /:").map(t => t.name), ["", "rev"]);
  assert.deepEqual(scan("Use /Tool_A. /Tool_A.v2: /skill:Tool_A. /skill:"), [
    { start: 4, end: 11, rawEnd: 12, name: "Tool_A", explicit: false },
    { start: 13, end: 23, rawEnd: 24, name: "Tool_A.v2", explicit: false },
    { start: 25, end: 38, rawEnd: 39, name: "Tool_A", explicit: true },
    { start: 40, end: 47, rawEnd: 47, name: "", explicit: true },
  ]);
});

test("leading command suppression distinguishes Set, space-only, whitespace, bash and trimming", () => {
  assert.deepEqual(scan("/summary /skill:commit", new Set(["summary"])), []);
  assert.deepEqual(scan("  /summary\n/skill:commit", new Set(["summary"])), []);

  const opts = { space: new Set(["agents"]), whitespace: new Set(["summary"]), bash: true, trimLeading: false };
  assert.deepEqual(scan("/agents /skill:commit", opts), []);
  assert.deepEqual(scan("/agents", opts), []);
  assert.equal(scan("/agents\n/skill:commit", opts).length, 2);
  assert.deepEqual(scan("/summary\n/skill:commit", opts), []);
  assert.deepEqual(scan("!echo /skill:commit", opts), []);
  assert.deepEqual(scan("!!/skill:commit", opts), []);
  assert.equal(scan("  /summary /skill:commit", opts).length, 2);
  assert.equal(scan("  !echo /skill:commit", opts).length, 1);
  assert.deepEqual(scan("  /summary /skill:commit", { ...opts, trimLeading: true }), []);
  assert.deepEqual(scan("  !echo /skill:commit", { ...opts, trimLeading: true }), []);
  assert.equal(scan("\\/summary /skill:commit", { ...opts, trimLeading: true }).length, 1);
});

const cyan = (part: string) => `\x1b[36m${part}\x1b[39m`;

test("highlights handles empty mentions, multiple mentions, cursor modes and wide/wrapped rows", () => {
  const rows = ["hi /skill:commit" + renderFakeCursor(" ")];
  assert.equal(highlights("hi /skill:commit", [])(rows, 16, cyan), rows);

  const multi = "/skill:commit,/skill:review /commit \\/skill:commit";
  const multiCalls = scan(multi).filter(m => m.explicit && skills.has(m.name));
  const multiOut = highlights(multi, multiCalls)(
    [`${CURSOR_MARKER}${renderFakeCursor("/")}` + multi.slice(1)],
    0,
    cyan,
  );
  assert.equal(
    multiOut[0],
    `${CURSOR_MARKER}${renderFakeCursor(cyan("/"))}` +
      `${cyan("skill:commit")},${cyan("/skill:review")} /commit \\/skill:commit`,
  );

  // Unfocused cursor (no CURSOR_MARKER) in the middle of a mention
  const unfocused = highlights("a /skill:commit", scan("a /skill:commit").filter(m => m.explicit))(
    ["a /skill:" + renderFakeCursor("c") + "ommit"],
    9,
    cyan,
  );
  assert.equal(unfocused[0], `a ${cyan("/skill:")}${renderFakeCursor(cyan("c"))}${cyan("ommit")}`);

  // Wrapped CJK + ZWJ emoji + combining mark through pi-tui Editor
  const tui = { terminal: { rows: 16 }, requestRender() {} };
  const theme = { borderColor: (s: string) => s, selectList: {} as never };
  const editor = new Editor(tui as never, theme as never);
  editor.focused = true;
  const rich = "👨‍👩‍👧‍👦 /skill:中文 /skill:cafe\u0301";
  editor.setText(rich);
  for (let i = 0; i < 6; i++) editor.handleInput("\x1b[D");
  const rendered = editor.render(12);
  const body = rendered.slice(1, -1);
  const { line, col } = editor.getCursor();
  const lines = editor.getLines();
  let cursor = col;
  for (let i = 0; i < line; i++) cursor += (lines[i]?.length ?? 0) + 1;
  const painted = highlights(rich, scan(rich).filter(m => m.explicit))(body, cursor, cyan);
  assert.ok(painted.every(row => visibleWidth(row) === 12));
  const styled = painted.flatMap(row => [...row.matchAll(/\x1b\[36m(.*?)\x1b\[39m/g)].map(m => m[1])).join("");
  assert.equal(styled, "/skill:中文/skill:cafe\u0301");
});

test("highlights preserves ANSI sequences in rows without shifting offsets or splitting codes", () => {
  const text1 = "/skill:commit end";
  const m1 = scan(text1);
  assert.deepEqual(
    highlights(text1, m1)(["/skill:commit \x1b[2mend\x1b[0m" + renderFakeCursor(" ")], text1.length, cyan),
    [`${cyan("/skill:commit")} \x1b[2mend\x1b[0m${renderFakeCursor(" ")}`],
  );

  const text2 = "a /skill:commit";
  const m2 = scan(text2);
  assert.deepEqual(
    highlights(text2, m2)([renderFakeCursor("a") + " \x1b]8;;https://ex\x07\x1b[2m/skill:commit\x1b[0m\x1b]8;;\x07"], 0, cyan),
    [`${renderFakeCursor("a")} \x1b]8;;https://ex\x07\x1b[2m${cyan("/skill:commit")}\x1b[0m\x1b]8;;\x07`],
  );

  const text3 = "hi \x1b[31mred\x1b[0m /skill:commit";
  const m3 = scan(text3);
  assert.deepEqual(
    highlights(text3, m3)([text3 + renderFakeCursor(" ")], text3.length, cyan),
    [`hi \x1b[31mred\x1b[0m ${cyan("/skill:commit")}${renderFakeCursor(" ")}`],
  );

  // ANSI code inside a highlighted span closes and re-opens style around the escape
  const text4 = "/skill:commit";
  assert.deepEqual(
    highlights(text4, scan(text4))(["/skill:\x1b[0mcommit" + renderFakeCursor(" ")], text4.length, cyan),
    [`${cyan("/skill:")}\x1b[0m${cyan("commit")}${renderFakeCursor(" ")}`],
  );
});

test("highlights guards missing cursors, out-of-bounds indices and literal fake-cursor text", () => {
  const text = "hi /skill:commit tail";
  const valid = scan(text);

  // Missing cursor returns rows unchanged
  const noCursor = [text];
  assert.equal(highlights(text, valid)(noCursor, 0, cyan), noCursor);

  // Out-of-bounds cursor returns rows unchanged
  const withCursor = [text + renderFakeCursor(" ")];
  assert.equal(highlights(text, valid)(withCursor, -1, cyan), withCursor);
  assert.equal(highlights(text, valid)(withCursor, text.length + 1, cyan), withCursor);

  // Out-of-bounds mention bounds clamp to [0, text.length] instead of filling to end
  const pastEnd: Mention[] = [{ start: 999, end: 1000, rawEnd: 1000, name: "x", explicit: true }];
  assert.deepEqual(highlights(text, pastEnd)(withCursor, text.length, cyan), withCursor);
  const clamped: Mention[] = [{ start: -5, end: 2, rawEnd: 2, name: "hi", explicit: true }];
  assert.deepEqual(
    highlights(text, clamped)(withCursor, text.length, cyan),
    [`${cyan("hi")} /skill:commit tail${renderFakeCursor(" ")}`],
  );
  const inverted: Mention[] = [{ start: 10, end: 5, rawEnd: 10, name: "x", explicit: true }];
  assert.deepEqual(highlights(text, inverted)(withCursor, text.length, cyan), withCursor);

  // Focused cursor prefers CURSOR_MARKER + fake cursor over literal fake cursor text earlier on line
  const tricky = `${renderFakeCursor("x")} /skill:commit`;
  const focusedRows = [tricky + CURSOR_MARKER + renderFakeCursor(" ")];
  assert.deepEqual(
    highlights(tricky, scan(tricky))(focusedRows, tricky.length, cyan),
    [`${renderFakeCursor("x")} ${cyan("/skill:commit")}${CURSOR_MARKER}${renderFakeCursor(" ")}`],
  );
});
