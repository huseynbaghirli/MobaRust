import assert from "node:assert/strict";
import { ftpRequestFrom, withCertificate } from "../src/ftp-session.ts";

const session = { hostname: "files.example.com", port: 21, username: null, auth: { kind: "none" } };

assert.deepEqual(ftpRequestFrom(session), {
  host: "files.example.com", port: 21, username: "anonymous", credentialId: undefined, security: "explicit", trustedCertificate: undefined,
}, "a session without choices is encrypted and public");

const saved = { ...session, username: "ops", auth: { kind: "password", credentialRef: "session-1" }, options: { ssh: { compression: true }, ftp: { security: "none" } } };
assert.equal(ftpRequestFrom(saved).security, "none");
assert.equal(ftpRequestFrom(saved).credentialId, "session-1");

const trusted = withCertificate(saved, "AB:CD");
assert.deepEqual(trusted.options, { ssh: { compression: true }, ftp: { security: "none", trusted_certificate: "AB:CD" } }, "other options stay");
assert.equal(saved.options.ftp.trusted_certificate, undefined, "the original is not changed");
assert.equal(withCertificate(trusted, "AB:CD"), null, "nothing to save when it is already known");
assert.equal(withCertificate(saved, undefined), null);
