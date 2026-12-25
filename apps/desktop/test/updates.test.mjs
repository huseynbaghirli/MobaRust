import assert from "node:assert/strict";
import { isDue, isNewer, versionOf } from "../src/updates.ts";

assert.deepEqual(["v1.2.3", "1.2.3", "v1.2.3-beta", "1.2", "../../x", null, 3].map(versionOf), ["1.2.3", "1.2.3", null, null, null, null, null]);
assert.deepEqual([["0.3.1", "0.3.0"], ["0.10.0", "0.9.9"], ["0.3.0", "0.3.0"], ["0.2.9", "0.3.0"], ["1.0.0", "0.9.9"]].map(([a, b]) => isNewer(a, b)), [true, true, false, false, true]);
const day = 24 * 60 * 60 * 1000;
assert.deepEqual([null, "nonsense", String(10 * day), String(10 * day - day), String(11 * day)].map((last) => isDue(last, 10 * day)), [true, true, false, true, true]);
globalThis.console.log("New version checks passed");
