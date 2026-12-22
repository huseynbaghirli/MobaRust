import assert from "node:assert/strict";
import { classifyConnectFailure, expectedFingerprintFor, isUserCancellation, keyMismatchesTrustedHop } from "../src/connect-failure.ts";

assert.equal(classifyConnectFailure("SSH host key rejected. Observed fingerprint SHA256:x. Verify"), "hostKey");
assert.equal(classifyConnectFailure("SSH host key rejected for jump host [h]:22. Observed"), "hostKey");
assert.equal(classifyConnectFailure("SSH agent authentication failed. Check"), "agent");
assert.equal(classifyConnectFailure("The server rejected SSH authentication. Check"), "auth");
assert.equal(classifyConnectFailure("The SSH operation timed out. Check"), "timeout");
assert.equal(classifyConnectFailure("boom"), "other");
assert.equal(isUserCancellation("SSH authentication was cancelled"), true);
assert.equal(isUserCancellation("boom"), false);

const trusted = { host: "a", port: 22, pinnedFingerprint: "SHA256:old" };
assert.equal(keyMismatchesTrustedHop(trusted, { host: "a", port: 22 }), true);
assert.equal(keyMismatchesTrustedHop({ host: "a", port: 22 }, { host: "a", port: 22 }), false);
assert.equal(keyMismatchesTrustedHop({ host: "a", port: 22, jumpHosts: [{ host: "j", port: 22, knownHostsPath: "p" }] }, { host: "j", port: 22 }), true);
assert.equal(keyMismatchesTrustedHop(trusted, { host: "a", port: 2222 }), false);
assert.equal(expectedFingerprintFor(trusted, { host: "a", port: 22 }), "SHA256:old");
