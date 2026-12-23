import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { cleanHighlightWords, highlightLine, highlightRules, highlightSettingsFromPrefs, isSyntaxMode, MAX_HIGHLIGHT_WORDS } from "../src/terminal-syntax.ts";

const paint = (line, mode = "keywords", words = []) => highlightLine(line, highlightRules({ mode, words })).map((s) => [line.slice(s.start, s.end), s.color]);

// Off colours nothing, not even the user's words.
assert.deepEqual(paint("ERROR 10.0.0.1 kafka", "default", [{ text: "kafka", color: "red" }]), []);

// Log words.
assert.deepEqual(paint("ERROR: build failed, warning issued, done"), [["ERROR", "red"], ["failed", "red"], ["warning", "yellow"], ["done", "green"]]);
assert.deepEqual(paint("[INFO] ok [DEBUG] level=error"), [["INFO", "blue"], ["ok", "green"], ["DEBUG", "brightBlack"], ["error", "red"]]);
assert.deepEqual(paint("java.lang.NullPointerException: x"), [["NullPointerException", "red"]]);
// Things that only look like problems.
assert.deepEqual(paint("tail error.log error_count /var/error 0 errors failed=0 inactive"), []);
assert.deepEqual(paint("failed=10"), [["failed", "red"]]);
assert.deepEqual(paint("worker 0 ERROR, 10 errors"), [["ERROR", "red"], ["errors", "red"]]);

// Addresses.
assert.deepEqual(paint("10.20.30.40 192.168.1.5:8080, 10.0.0.0/24. (8.8.8.8)").map(([text]) => text), ["10.20.30.40", "192.168.1.5:8080", "10.0.0.0/24", "8.8.8.8"]);
assert.deepEqual(paint("999.1.1.1 1.2.3.4.5 10.0.0.256 1.2.3 v1.2.3.4"), []);

// The user's words: literal, whole, any case, and ahead of built-in rules.
const words = [{ text: "error", color: "magenta" }, { text: "a.b*(c", color: "blue" }, { text: "sifariş", color: "green" }, { text: "order-service", color: "cyan" }];
assert.deepEqual(paint("ERROR", "keywords", words), [["ERROR", "magenta"]]);
assert.deepEqual(paint("a.b*(c axbbb(c", "keywords", words), [["a.b*(c", "blue"]]);
assert.deepEqual(paint("SIFARIŞ sifarişlər sifariş", "keywords", words), [["SIFARIŞ", "green"], ["sifariş", "green"]]);
assert.deepEqual(paint("order-service order-services", "sql", words), [["order-service", "cyan"], ...paint("order-services", "sql")]);

// Stored values are validated.
assert.deepEqual(highlightSettingsFromPrefs(null, null), { mode: "keywords", words: [] });
assert.deepEqual(highlightSettingsFromPrefs("nope", "{broken"), { mode: "keywords", words: [] });
assert.equal(highlightSettingsFromPrefs("default", null).mode, "default");
assert.deepEqual(cleanHighlightWords([{ text: " kafka ", color: "red" }, { text: "KAFKA", color: "blue" }, { text: "", color: "red" }, { text: "x", color: "url(evil)" }, null, 5]), [{ text: "kafka", color: "red" }]);
assert.equal(cleanHighlightWords(Array.from({ length: 80 }, (_, i) => ({ text: `w${i}`, color: "red" }))).length, MAX_HIGHLIGHT_WORDS);

// Other modes keep working.
assert.deepEqual(paint('echo "hi" # note', "shell"), [["echo", "blue"], ['"hi"', "green"], ["# note", "brightBlack"]]);
assert.equal(paint('# "quoted" comment', "shell").length, 1);
assert.deepEqual(paint("interface Gi0/1 ip address 10.0.0.1", "cisco").at(-1), ["10.0.0.1", "cyan"]);
assert.equal(paint("select * from t where a = 'x'", "sql").length >= 4, true);
assert.equal(isSyntaxMode("perl") && !isSyntaxMode("nope"), true);

// A very long hostile line must stay fast.
const started = performance.now();
for (const line of ["A".repeat(20000), "1.".repeat(10000), "error ".repeat(3000), "0 ".repeat(10000)]) paint(line, "keywords", words);
assert.equal(performance.now() - started < 1500, true, `slow: ${performance.now() - started} ms`);
