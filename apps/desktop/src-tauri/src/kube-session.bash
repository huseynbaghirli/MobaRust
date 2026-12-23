# Loaded by MobaRust into the bash of a Kubernetes tab, after the user's setup.
[ -f "$HOME/.bashrc" ] && . "$HOME/.bashrc"
export KUBECONFIG="$MOBARUST_KUBECONFIG" PATH="$MOBARUST_KUBE_BIN:$PATH"
if ! type _get_comp_words_by_ref >/dev/null 2>&1; then
  for file in /usr/share/bash-completion/bash_completion /opt/homebrew/etc/profile.d/bash_completion.sh /usr/local/etc/profile.d/bash_completion.sh /etc/bash_completion; do
    [ -r "$file" ] && . "$file" && break
  done
fi
alias k=kubectl
eval "$(kubectl completion bash 2>/dev/null)"
type __start_kubectl >/dev/null 2>&1 && complete -o default -F __start_kubectl k
# Not `compgen -W`: it would run command substitutions found in a name.
_mobarust_names() {
  local name
  COMPREPLY=()
  while IFS= read -r name; do
    [[ $name == "${COMP_WORDS[COMP_CWORD]}"* ]] && COMPREPLY+=("$(printf '%q' "$name")")
  done
}
_mobarust_kubectx() { _mobarust_names < <(kubectl config get-contexts -o name 2>/dev/null); }
_mobarust_kubens() { _mobarust_names < <(kubectl get namespaces -o name --request-timeout=5s 2>/dev/null | sed 's|^namespace/||'); }
complete -F _mobarust_kubectx kubectx
complete -F _mobarust_kubens kubens
