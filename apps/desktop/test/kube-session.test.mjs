import assert from "node:assert/strict";
import { isNamespaceName, kubeconfigOfTab, kubeDetails, kubeEnvironment, kubeSessionName, otherVariables } from "../src/kube-session.ts";

const details = { path: "C:\\k\\prod.kubeconfig", context: "prod", namespace: "web" };
const environment = kubeEnvironment(details, [["EDITOR", "vim"], ["KUBECONFIG", "old"], ["MOBARUST_KUBE_CONTEXT", "old"]]);
assert.deepEqual(kubeDetails({ protocol: "LOCAL", environment }), details);
assert.deepEqual(otherVariables(environment), [["EDITOR", "vim"]]);
assert.equal(environment.length, 4);
assert.equal(kubeDetails({ protocol: "LOCAL", environment: kubeEnvironment({ ...details, namespace: "" }) }).namespace, "");

// An ordinary local session with its own KUBECONFIG stays an ordinary session.
assert.equal(kubeDetails({ protocol: "LOCAL", environment: [["KUBECONFIG", "x"]] }), null);
assert.equal(kubeDetails({ protocol: "SSH", environment }), null);
assert.equal(kubeDetails({ protocol: "LOCAL" }), null);

assert.equal(kubeconfigOfTab([["KUBECONFIG", "a;b"], ["MOBARUST_KUBE_BIN", "bin"]]), "a;b");
assert.equal(kubeconfigOfTab([["KUBECONFIG", "a"]]), null);
assert.equal(kubeconfigOfTab(undefined), null);

const file = (path) => ({ path, current: "admin@prod", contexts: [] });
assert.equal(kubeSessionName(file("C:\\Users\\a\\.kube\\shop-prod-readonly.kubeconfig")), "shop-prod-readonly");
assert.equal(kubeSessionName(file("/home/a/.kube/config")), "admin@prod");
assert.equal(kubeSessionName(file("/x/team.yaml")), "team");

for (const good of ["default", "kube-system", "a"]) assert.equal(isNamespaceName(good), true);
for (const bad of ["", "-a", "a-", "A", "a b", "x".repeat(64)]) assert.equal(isNamespaceName(bad), false);
