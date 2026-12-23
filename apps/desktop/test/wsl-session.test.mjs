import assert from "node:assert/strict";
import { isLinuxUsername, usableDistributions, wslDetails, wslEnvironment } from "../src/wsl-session.ts";

const full = { distribution: "Ubuntu-22.04", username: "deploy" };
assert.deepEqual(wslDetails({ protocol: "LOCAL", environment: wslEnvironment(full) }), full);
assert.deepEqual(wslEnvironment({ distribution: "Debian", username: "" }).length, 1);
assert.equal(wslDetails({ protocol: "LOCAL", environment: [["A", "b"]] }), null);
assert.equal(wslDetails({ protocol: "SSH", environment: wslEnvironment(full) }), null);
assert.equal(wslDetails({ protocol: "LOCAL" }), null);

assert.deepEqual(usableDistributions(["Ubuntu", "docker-desktop", "docker-desktop-data", "Kali"]), ["Ubuntu", "Kali"]);

for (const good of ["root", "deploy", "a.b-c_1"]) assert.equal(isLinuxUsername(good), true);
for (const bad of ["", "-u", "a b", "1x", "a;b"]) assert.equal(isLinuxUsername(bad), false);
