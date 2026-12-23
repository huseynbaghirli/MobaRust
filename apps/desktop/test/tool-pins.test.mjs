import assert from "node:assert/strict";
import { parsePinnedTools, togglePinnedTool } from "../src/tool-pins.ts";

assert.deepEqual(parsePinnedTools(null), []);
assert.deepEqual(parsePinnedTools("not json"), []);
assert.deepEqual(parsePinnedTools('{"a":1}'), []);
assert.deepEqual(parsePinnedTools('["diff","nope","diff",3,"wol"]'), ["diff", "wol"]);
assert.deepEqual(togglePinnedTool([], "text"), ["text"]);
assert.deepEqual(togglePinnedTool(["text", "diff"], "text"), ["diff"]);
const original = ["diff"];
togglePinnedTool(original, "wol");
assert.deepEqual(original, ["diff"]);
