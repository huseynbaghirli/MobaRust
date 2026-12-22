import assert from "node:assert/strict";
import {
  changeCase, convertLineEnding, detectLineEnding, expandToLines, findMatches, indentLines,
  leadingSpacesToTabs, lineOfOffset, lineStartOffset, markWhitespace, nextMatchIndex,
  outdentLines, previousMatchIndex, replaceMatches, sortLines, tabsToSpaces, transformRegion,
  trimTrailingWhitespace, uniqueLines,
} from "../src/remote-editor-tools.ts";

const plain = { matchCase: false, regex: false };
const regex = { matchCase: false, regex: true };

assert.equal(detectLineEnding("a\nb"), "lf");
assert.equal(detectLineEnding("a\r\nb\r\n"), "crlf");
assert.equal(detectLineEnding("a\rb"), "cr");
assert.equal(detectLineEnding("a\r\nb\n"), "mixed");
assert.equal(detectLineEnding("abc"), "none");
assert.equal(convertLineEnding("a\r\nb\nc\r", "lf"), "a\nb\nc\n");
assert.equal(convertLineEnding("a\nb", "crlf"), "a\r\nb");

assert.deepEqual(findMatches("Foo foo FOO", "foo", plain).matches.length, 3);
assert.equal(findMatches("Foo foo FOO", "foo", { matchCase: true, regex: false }).matches.length, 1);
assert.equal(findMatches("a.b", ".", plain).matches.length, 1, "literal dot is escaped");
assert.equal(findMatches("a1 b22", "\\d+", regex).matches.length, 2);
assert.ok(findMatches("x", "(", regex).error, "invalid regex reports an error");
assert.equal(findMatches("abc", "x*", regex).matches.length > 0, true, "empty matches terminate");

const hits = findMatches("a b a b a", "a", plain).matches;
assert.equal(nextMatchIndex(hits, 0), 0);
assert.equal(nextMatchIndex(hits, 3), 1);
assert.equal(nextMatchIndex(hits, 99), 0, "wraps to the first match");
assert.equal(previousMatchIndex(hits, 99), 2);
assert.equal(previousMatchIndex(hits, 1), 0);
assert.equal(previousMatchIndex(hits, 0), 2, "wraps to the last match");
assert.equal(nextMatchIndex([], 0), -1);

assert.equal(replaceMatches("a-b-c", "-", "+", plain), "a+b+c");
assert.equal(replaceMatches("a-b-c", "-", "+", plain, 1), "a-b+c");
assert.equal(replaceMatches("john smith", "(\\w+) (\\w+)", "$2, $1", regex), "smith, john");
assert.equal(replaceMatches("price", "price", "$1", plain), "$1", "literal mode never expands $");
assert.equal(replaceMatches("abc", "(", "x", regex), "abc", "invalid pattern leaves text alone");

const text = "one\ntwo\nthree";
assert.equal(lineOfOffset(text, 0), 1);
assert.equal(lineOfOffset(text, 5), 2);
assert.equal(lineStartOffset(text, 3), 8);
assert.equal(lineStartOffset(text, 99), 8, "clamps to the last line");

assert.deepEqual(expandToLines(text, { start: 5, end: 6 }), { start: 4, end: 7 });
assert.deepEqual(expandToLines(text, { start: 0, end: 1 }), { start: 0, end: 3 });
assert.deepEqual(expandToLines("a\nb\n", { start: 0, end: 2 }), { start: 0, end: 1 }, "trailing newline excluded");

const whole = transformRegion("b\na", { start: 0, end: 0 }, "lines", (value) => sortLines(value, false));
assert.equal(whole.text, "a\nb");
const part = transformRegion("z\nb\na\ny", { start: 2, end: 5 }, "lines", (value) => sortLines(value, false));
assert.equal(part.text, "z\na\nb\ny");
const exact = transformRegion("hello world", { start: 6, end: 11 }, "exact", (value) => changeCase(value, "upper"));
assert.equal(exact.text, "hello WORLD");

assert.equal(tabsToSpaces("\tx\nab\tc", 4), "    x\nab  c");
assert.equal(leadingSpacesToTabs("        x\n  y", 4), "\t\tx\n  y");
assert.equal(sortLines("b\na\nB\n", false), "a\nb\nB\n");
assert.equal(sortLines("a\nc\nb", true), "c\nb\na");
assert.equal(sortLines("item10\nitem2", false), "item2\nitem10", "natural order");
assert.equal(uniqueLines("a\nb\na\n\n\nc"), "a\nb\n\n\nc");
assert.equal(trimTrailingWhitespace("a  \nb\t\n c"), "a\nb\n c");
assert.equal(indentLines("a\n\nb", "  "), "  a\n\n  b");
assert.equal(outdentLines("    a\n  b\n\tc\nd", 4), "a\nb\nc\nd");

assert.equal(
  markWhitespace('a <span class="x">b c</span>\t\n'),
  'a<span class="remote-editor-ws">\u00b7</span><span class="x">b<span class="remote-editor-ws">\u00b7</span>c</span><span class="remote-editor-ws-tab">\t</span><span class="remote-editor-ws-eol">\u00b6</span>\n',
);
