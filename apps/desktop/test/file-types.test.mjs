import assert from "node:assert/strict";
import { fileBadge, fileExtension, isSafeToOpen, opensAsText } from "../src/file-types.ts";

assert.equal(fileExtension("a.b.JAR"), "jar");
assert.equal(fileExtension(".bashrc"), "");
assert.equal(fileBadge("Main.java")?.label, "JV");
assert.equal(fileBadge("x.py")?.label, "PY");
assert.equal(fileBadge("noext"), null);
assert.equal(opensAsText("cms.jar"), false);
assert.equal(opensAsText("notes.txt"), true);
assert.equal(opensAsText("Makefile"), true);
assert.equal(opensAsText("avis_library.tar.gz"), false);
for (const name of ["a.java", "report.PDF", "notes.txt", "Makefile", ".bashrc", "logs.tar.gz"]) assert.equal(isSafeToOpen(name), true, name);
for (const name of ["app.jar", "x.py", "x.pyc", "link.url", "disk.iso", "help.chm", "book.xlsm", "run.sh", "page.hta", "a.unknown", "a.py. ", "x.py.", ".bat", ".py", "old.doc"]) assert.equal(isSafeToOpen(name), false, name);
