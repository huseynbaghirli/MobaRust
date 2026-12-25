// The build translates known texts only, and never what the program compares.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { knownTexts, localeFolder, translate } from "../translate.mjs";

const known = new Set(["Open", "Save file", "Edit {0}", "Showing {0} of {1}", "Name", "Not ready"]);
const run = (source) => translate("x.tsx", source, (text) => known.has(text)).replace(/^import .*?;(?=const)/, "");
assert.equal(run('const a = <b title="Save file" id="Open">Name <i>{x}</i></b>;'), 'const a = <b title={__t("Save file")} id="Open">{__t("Name")}{" "}<i>{x}</i></b>;');
assert.equal(run("const a = <b>Showing {n} of {all.length}</b>;"), 'const a = <b>{...__tx("Showing {0} of {1}", n, all.length)}</b>;');
assert.equal(run("const a = `Edit ${name}`, b = { label: \"Open\", state: \"Open\" };"), 'const a = __t("Edit {0}", name), b = { label: __t("Open"), state: "Open" };');
for (const same of ['const a = b === "Not ready" ? c("Not ready") : d;', 'const a = b["Save file"];', "type A = \"Save file\";", 'const a = <b>{user.name}</b>;']) assert.equal(run(same), same);
assert.equal(run('const a = <b className="Open">{busy ? "Open" : value}</b>;'), 'const a = <b className="Open">{busy ? __t("Open") : value}</b>;');

const used = new Set();
const texts = knownTexts();
const src = new globalThis.URL("../src/", import.meta.url);
for (const name of readdirSync(src).filter((file) => /\.tsx?$/.test(file))) for (const answer of [() => false, (text) => texts.has(text)]) translate(name, readFileSync(new globalThis.URL(name, src), "utf8"), (text) => { used.add(text); return answer(text); });
const parts = (text) => [...new Set([...text.matchAll(/\{(\d+)\}/g)].map(([, index]) => index))].sort().join();
assert.deepEqual([...texts].filter((text) => !used.has(text)), [], "not used any more");
for (const file of readdirSync(localeFolder)) {
  const table = JSON.parse(readFileSync(new globalThis.URL(file, localeFolder), "utf8"));
  assert.deepEqual([...texts].filter((text) => !Object.hasOwn(table, text)), [], `${file}: missing`);
  for (const [text, found] of Object.entries(table)) for (const form of typeof found === "string" ? [found] : Object.values(found)) {
    assert.ok(form.trim(), `${file}: empty: ${text}`);
    assert.ok(parts(form) === parts(text) || typeof found === "object", `${file}: other values: ${text}`);
  }
}
globalThis.console.log(`${texts.size} texts in ${readdirSync(localeFolder).length + 1} languages; ${used.size - texts.size} other strings stay in English.`);
