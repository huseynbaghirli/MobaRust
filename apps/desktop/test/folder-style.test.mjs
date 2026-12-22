import assert from "node:assert/strict";
import { isFolderImage, checkFolderName, parseFolderStyles, renameKeys, renameList, renamedPath } from "../src/folder-style.ts";

assert.deepEqual(parseFolderStyles(null), {});
assert.deepEqual(parseFolderStyles("not json"), {});
assert.deepEqual(parseFolderStyles("[]"), {});
assert.deepEqual(
  parseFolderStyles(JSON.stringify({ A: { color: "#ff0000", icon: "server" }, B: { color: "red", icon: "nope" }, C: 5 })),
  { A: { color: "#ff0000", icon: "server" } },
);
assert.equal(isFolderImage("data:image/png;base64,iVBORw0KGgo="), true);
assert.equal(isFolderImage("data:image/svg+xml;base64,AAAA"), false);
assert.equal(isFolderImage("data:image/png;base64,AA\"onerror=x"), false);
assert.equal(isFolderImage(`data:image/png;base64,${"A".repeat(20000)}`), false);
assert.equal(renamedPath("Lab", "Lab", "Prod"), "Prod");
assert.equal(renamedPath("Lab/Web", "Lab", "Prod"), "Prod/Web");
assert.equal(renamedPath("Laboratory", "Lab", "Prod"), null);
assert.deepEqual(renameKeys({ "Lab/Web": 1, Other: 2 }, "Lab", "Prod"), { "Prod/Web": 1, Other: 2 });
assert.deepEqual(renameList(["Lab", "Lab/x", "Z"], "Lab", "P"), ["P", "P/x", "Z"]);
assert.equal(checkFolderName("  ").ok, false);
assert.equal(checkFolderName("a/b").ok, false);
assert.deepEqual(checkFolderName(" Web "), { ok: true, name: "Web" });
