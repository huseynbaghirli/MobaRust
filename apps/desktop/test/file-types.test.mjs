import assert from "node:assert/strict";
import { fileBadge, fileExtension, opensAsText, runsCodeWhenOpened } from "../src/file-types.ts";

assert.equal(fileExtension("a.b.JAR"), "jar");
assert.equal(fileExtension(".bashrc"), "");
assert.equal(fileBadge("Main.java")?.label, "JV");
assert.equal(fileBadge("x.py")?.label, "PY");
assert.equal(fileBadge("noext"), null);
assert.equal(opensAsText("cms.jar"), false);
assert.equal(opensAsText("notes.txt"), true);
assert.equal(opensAsText("Makefile"), true);
assert.equal(opensAsText("avis_library.tar.gz"), false);
assert.equal(runsCodeWhenOpened("avisConf.jar"), true);
assert.equal(runsCodeWhenOpened("a.java"), false);
