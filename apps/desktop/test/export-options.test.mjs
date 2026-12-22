import assert from "node:assert/strict";
import { stripUsernames } from "../src/export-options.ts";

const out = JSON.parse(stripUsernames(JSON.stringify({ sessions: [{ name: "a", username: "root", jump: [{ host: "h", username: "u" }] }] })));
assert.deepEqual(out, { sessions: [{ name: "a", jump: [{ host: "h" }] }] });
assert.throws(() => stripUsernames("{"));
