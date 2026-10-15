// MOCKED tests: no real Claude calls. Live tests are in test/live.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EditorState, EditorSelection } from "@codemirror/state";
import { history, undo, redo } from "@codemirror/commands";
import {
	buildArgs, cleanOutput, DEFAULT_SETTINGS, formatSelection, parseResult, runCli, systemPrompt,
	type EditorLike, type Pos,
} from "../src/core.ts";

// CodeMirror 6 editor (what Obsidian uses) wrapped in the Editor API subset; replaceRange is a single
// transaction, exactly like Obsidian's Editor.replaceRange.
function cmEditor(doc: string, selFrom: number, selTo: number) {
	let state = EditorState.create({ doc, extensions: [history()], selection: EditorSelection.single(selFrom, selTo) });
	const off = (p: Pos) => state.doc.line(p.line + 1).from + p.ch;
	const pos = (o: number): Pos => { const l = state.doc.lineAt(o); return { line: l.number - 1, ch: o - l.from }; };
	const run = (cmd: typeof undo) => cmd({ state, dispatch: (tr) => { state = tr.state; } });
	const ed: EditorLike & { doc(): string; select(a: number, b: number): void; type(at: number, s: string): void } = {
		listSelections: () => state.selection.ranges.map((r) => ({ anchor: pos(r.anchor), head: pos(r.head) })),
		getSelection: () => state.sliceDoc(state.selection.main.from, state.selection.main.to),
		getCursor: (w) => pos(w === "from" ? state.selection.main.from : state.selection.main.to),
		getRange: (a, b) => state.sliceDoc(off(a), off(b)),
		replaceRange: (t, a, b) => { state = state.update({ changes: { from: off(a), to: off(b), insert: t } }).state; },
		doc: () => state.doc.toString(),
		select: (a, b) => { state = state.update({ selection: EditorSelection.single(a, b) }).state; },
		type: (at, s) => { state = state.update({ changes: { from: at, insert: s } }).state; },
	};
	return { ed, undo: () => run(undo), redo: () => run(redo) };
}

const BEFORE = "# Title\n\nIntro line.  \n";
const AFTER = "\n\nTail text\r\nwith CRLF ✓\n";
const setup = (sel: string) => cmEditor(BEFORE + sel + AFTER, BEFORE.length, BEFORE.length + sel.length);
const opts = (format: (t: string) => Promise<string>, extra = {}) =>
	({ maxChars: 20000, stillValid: () => true, format, ...extra });
const fmt = async (t: string) => cleanOutput("**Formatted** " + t.trim(), t);

for (const [name, sel] of [
	["single paragraph", "Waterfall is a linear model."],
	["multiple paragraphs", "First para.\n\nSecond para."],
	["a list", "- a\n- b\n- c"],
	["existing markdown", "## 1. Heading\n\n**bold** and `code` and $x^2$"],
] as const) {
	test(`replaces only the selection: ${name}`, async () => {
		const { ed } = setup(sel);
		const doc = ed.doc(), start = BEFORE.length, end = start + sel.length;
		await formatSelection(ed, opts(fmt));
		assert.equal(ed.doc(), doc.slice(0, start) + "**Formatted** " + sel + doc.slice(end));
	});
}

test("no selection is refused and nothing is sent", async () => {
	const { ed } = cmEditor("some text", 3, 3);
	let called = false;
	await assert.rejects(formatSelection(ed, opts(async () => { called = true; return "x"; })), /Highlight/);
	assert.equal(called, false);
	assert.equal(ed.doc(), "some text");
});

test("only the selected text is passed to the formatter", async () => {
	const { ed } = setup("ONLY THIS");
	let seen = "";
	await formatSelection(ed, opts(async (t) => { seen = t; return t; }));
	assert.equal(seen, "ONLY THIS");
});

for (const [name, err] of [
	["backend error", new Error("Claude Code error: boom")],
	["empty output", new Error("Claude returned an empty result.")],
	["timeout", new Error("Claude Code timed out after 120s.")],
] as const) {
	test(`${name} leaves the note unchanged`, async () => {
		const { ed } = setup("Keep me.");
		const doc = ed.doc();
		await assert.rejects(formatSelection(ed, opts(async () => { throw err; })));
		assert.equal(ed.doc(), doc);
	});
}

test("switching notes while processing prevents replacement", async () => {
	const { ed } = setup("Keep me.");
	const doc = ed.doc();
	await assert.rejects(formatSelection(ed, opts(fmt, { stillValid: () => false })), /changed/);
	assert.equal(ed.doc(), doc);
});

test("changing the selection while processing prevents replacement", async () => {
	const { ed } = setup("Keep me.");
	const doc = ed.doc();
	await assert.rejects(formatSelection(ed, opts(async (t) => { ed.select(0, 3); return fmt(t); })), /changed/);
	assert.equal(ed.doc(), doc);
});

test("editing the selected text while processing prevents replacement", async () => {
	const { ed } = setup("Keep me.");
	await assert.rejects(formatSelection(ed, opts(async (t) => { ed.type(BEFORE.length + 2, "X"); return fmt(t); })), /changed/);
	assert.ok(ed.doc().includes("KeXep me."));
});

test("undo restores the original, redo restores the formatted text", async () => {
	const { ed, undo, redo } = setup("Original text.");
	const original = ed.doc();
	await formatSelection(ed, opts(fmt));
	const formatted = ed.doc();
	assert.notEqual(formatted, original);
	assert.ok(undo());
	assert.equal(ed.doc(), original);
	assert.ok(redo());
	assert.equal(ed.doc(), formatted);
});

test("selection over the size limit is refused", async () => {
	const { ed } = setup("x".repeat(101));
	await assert.rejects(formatSelection(ed, opts(fmt, { maxChars: 100 })), /limit is 100/);
});

test("multiple cursors are refused", async () => {
	const { ed } = setup("abc");
	const multi = { ...ed, listSelections: () => [...ed.listSelections(), ...ed.listSelections()] };
	await assert.rejects(formatSelection(multi, opts(fmt)), /Multiple/);
});

// ---- output validation ----
test("cleanOutput unwraps a whole-response fence, keeps selection whitespace, normalizes CRLF", () => {
	assert.equal(cleanOutput("```markdown\r\n- a\r\n- b\r\n```", "\n a b \n"), "\n - a\n- b \n");
});
test("cleanOutput keeps a fence when the selection was a code block", () => {
	assert.equal(cleanOutput("```\ncode\n```", "```\ncode\n```"), "```\ncode\n```");
});
test("cleanOutput rejects empty and runaway output", () => {
	assert.throws(() => cleanOutput("  \n ", "abc"), /empty/);
	assert.throws(() => cleanOutput("x".repeat(5000), "abc"), /long/);
});

// ---- CLI result parsing ----
const res = (o: object, code = 0) => ({ code, stdout: JSON.stringify(o), stderr: "", timedOut: false });
test("parseResult accepts a successful result", () => {
	assert.equal(parseResult(res({ type: "result", subtype: "success", is_error: false, result: "ok" }), 1), "ok");
});
test("parseResult rejects banners/diagnostics, errors, auth failures, timeouts", () => {
	assert.throws(() => parseResult({ code: 0, stdout: "Welcome to Claude Code!\nok", stderr: "", timedOut: false }, 1), /Unexpected/);
	assert.throws(() => parseResult(res({ type: "result", subtype: "error_during_execution", is_error: true, result: "x" }, 1), 1), /error/);
	assert.throws(() => parseResult(res({ type: "result", subtype: "success", is_error: true, result: "Not logged in · Please run /login" }, 1), 1), /not signed in/);
	assert.throws(() => parseResult(res({ type: "result", subtype: "success", is_error: false, result: "ok" }, 1), 1), /Claude Code error/);
	assert.throws(() => parseResult({ code: null, stdout: "", stderr: "", timedOut: true }, 5), /timed out after 5s/);
});

// ---- process invocation (fake CLI = node itself) ----
const node = (src: string, input = "", ms = 10000) => runCli(process.execPath, ["-e", src], input, ms);
test("runCli delivers stdin (Unicode, CRLF) and separates stdout from stderr", async () => {
	const r = await node("let d='';process.stdin.setEncoding('utf8').on('data',c=>d+=c).on('end',()=>{console.error('diag');process.stdout.write(d)})", "héllo ✓\r\nline");
	assert.equal(r.stdout, "héllo ✓\r\nline");
	assert.equal(r.stderr.trim(), "diag");
	assert.equal(r.code, 0);
});
test("runCli reports nonzero exit codes", async () => {
	assert.equal((await node("process.exit(3)")).code, 3);
});
test("runCli kills the process on timeout", async () => {
	const r = await node("setTimeout(()=>{}, 60000)", "", 300);
	assert.equal(r.timedOut, true);
});
test("runCli reports a missing executable clearly", async () => {
	await assert.rejects(runCli("definitely-not-claude-xyz", [], "", 1000), /not found/);
});
test("runCli does not pass an API key to the CLI", async () => {
	process.env.ANTHROPIC_API_KEY = "sk-test-not-real";
	const r = await node("process.stdout.write(String(process.env.ANTHROPIC_API_KEY))");
	delete process.env.ANTHROPIC_API_KEY;
	assert.equal(r.stdout, "undefined");
});

// ---- args & prompt ----
test("CLI args disable tools, MCP, settings and persistence; selection is never an argument", () => {
	const a = buildArgs(DEFAULT_SETTINGS);
	for (const f of ["-p", "--strict-mcp-config", "--no-session-persistence"]) assert.ok(a.includes(f));
	assert.equal(a[a.indexOf("--tools") + 1], "");
	assert.equal(a[a.indexOf("--setting-sources") + 1], "");
});
test("settings change the prompt", () => {
	assert.match(systemPrompt({ ...DEFAULT_SETTINGS, keyIdeaCallouts: false }), /Do not use key-idea callouts/);
	assert.match(systemPrompt({ ...DEFAULT_SETTINGS, preserveHeadingNumbers: false }), /renumber/);
});
