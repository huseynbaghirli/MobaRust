# Loaded by MobaRust into the fish of a Kubernetes tab, after the user's setup.
set -gx KUBECONFIG $MOBARUST_KUBECONFIG
set -gx PATH $MOBARUST_KUBE_BIN $PATH
kubectl completion fish 2>/dev/null | source
alias k kubectl
complete -c k -w kubectl
complete -c kubectx -f -a '(kubectl config get-contexts -o name 2>/dev/null)'
complete -c kubens -f -a "(kubectl get namespaces -o name --request-timeout=5s 2>/dev/null | string replace 'namespace/' '')"
