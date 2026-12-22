import assert from "node:assert/strict";
import { highlightLine, isSyntaxMode } from "../src/terminal-syntax.ts";

assert.deepEqual(highlightLine("anything", "default"), []);
const kw = highlightLine("ERROR: build failed, warning issued, done", "keywords");
assert.deepEqual(kw.map((s) => s.color), ["#f87171", "#f87171", "#fbbf24", "#4ade80"]);
const shell = highlightLine('echo "hi" # note', "shell");
assert.equal(shell.some((s) => s.color === "#8b949e" && s.start === 10), true);
assert.equal(shell.filter((s) => s.color === "#4ade80").length, 1);
const cisco = highlightLine("interface Gi0/1 ip address 10.0.0.1", "cisco");
assert.equal(cisco.some((s) => s.color === "#22d3ee"), true);
assert.equal(highlightLine("select * from t where a = 'x'", "sql").length >= 4, true);
const nested = highlightLine('# "quoted" comment', "shell");
assert.equal(nested.length, 1);
assert.equal(isSyntaxMode("perl"), true);
assert.equal(isSyntaxMode("nope"), false);
