# Loaded by MobaRust into the zsh of a Kubernetes tab, after the user's setup.
ZDOTDIR="$HOME"
# The system setup may have placed the history next to this file.
[[ $HISTFILE == "$MOBARUST_KUBE_BIN"/* ]] && HISTFILE="$HOME/.zsh_history"
[ -f "$HOME/.zshrc" ] && . "$HOME/.zshrc"
export KUBECONFIG="$MOBARUST_KUBECONFIG" PATH="$MOBARUST_KUBE_BIN:$PATH"
(( $+functions[compdef] )) || { autoload -Uz compinit && compinit -i -d "$MOBARUST_KUBE_BIN/zcompdump" }
alias k=kubectl
eval "$(kubectl completion zsh 2>/dev/null)"
(( $+functions[_kubectl] )) && compdef _kubectl kubectl k
_mobarust_kubectx() { compadd -- ${(f)"$(kubectl config get-contexts -o name 2>/dev/null)"} }
_mobarust_kubens() { compadd -- ${${(f)"$(kubectl get namespaces -o name --request-timeout=5s 2>/dev/null)"}#namespace/} }
compdef _mobarust_kubectx kubectx
compdef _mobarust_kubens kubens
