import assert from "node:assert/strict";
import { isFingerprint, isSwitch, parseHostMap, rejectedCertificate, remoteDesktopScale, shortFingerprint, withHost } from "../src/remote-desktop-session.ts";

const print = "0a".repeat(32);
assert.equal(rejectedCertificate(`The RDP server certificate is not trusted (SHA-256 ${print})`), print);
assert.equal(rejectedCertificate("The RDP server did not answer"), null);
assert.equal(rejectedCertificate(null), null);
assert.equal(shortFingerprint(print), "0A0A 0A0A 0A0A 0A0A 0A0A 0A0A 0A0A 0A0A");

assert.deepEqual(parseHostMap(null, isFingerprint), {});
assert.deepEqual(parseHostMap("{broken", isFingerprint), {});
assert.deepEqual(parseHostMap("[1]", isFingerprint), {});
assert.deepEqual(parseHostMap(JSON.stringify({ a: print, b: "short", c: 4 }), isFingerprint), { a: print });
assert.deepEqual(parseHostMap('{"a":false,"b":"no"}', isSwitch), { a: false });

const map = withHost({ a: 1, b: 2 }, "a", 3);
assert.deepEqual(map, { b: 2, a: 3 });
let many = {};
for (let index = 0; index < 510; index += 1) many = withHost(many, `h${index}`, index);
assert.equal(Object.keys(many).length, 500);
assert.equal(many.h0, undefined);

assert.equal(remoteDesktopScale(1), 100);
assert.equal(remoteDesktopScale(1.25), 125);
assert.equal(remoteDesktopScale(0.5), 100);
assert.equal(remoteDesktopScale(NaN), 100);
