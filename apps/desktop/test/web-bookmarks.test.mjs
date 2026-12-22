import assert from "node:assert/strict";
import { normalizeWebUrl, parseBookmarks } from "../src/web-bookmarks.ts";

assert.equal(normalizeWebUrl("example.com"), "https://example.com/");
assert.equal(normalizeWebUrl("http://a.test:8080/x"), "http://a.test:8080/x");
assert.equal(normalizeWebUrl("javascript:alert(1)"), null);
assert.equal(normalizeWebUrl("file:///etc/passwd"), null);
assert.equal(normalizeWebUrl("https://u:p@a.test"), null);
assert.equal(normalizeWebUrl("  "), null);
assert.deepEqual(parseBookmarks('[{"id":"1","name":"A","url":"a.test"},{"id":"2","name":"B","url":"ftp://x"}]'), [{ id: "1", name: "A", url: "https://a.test/" }]);
assert.deepEqual(parseBookmarks("nope"), []);
