# Loaded by MobaRust into the PowerShell of a Kubernetes tab. cmd.exe cannot
# complete kubectl commands; PowerShell can.
# A profile may have pointed kubectl somewhere else.
$env:KUBECONFIG = $env:MOBARUST_KUBECONFIG

Set-Alias -Name k -Value kubectl -Scope Global

function global:kubectx {
    param([ArgumentCompleter({
        param($command, $parameter, $word)
        kubectl config get-contexts -o name 2>$null | Where-Object { $_ -like "$word*" }
    })][string]$Context)
    if ($Context) { kubectl config use-context -- $Context } else { kubectl config get-contexts }
}

function global:kubens {
    param([ArgumentCompleter({
        param($command, $parameter, $word)
        kubectl get namespaces -o name --request-timeout=5s 2>$null | ForEach-Object { $_ -replace '^namespace/', '' } | Where-Object { $_ -like "$word*" }
    })][string]$Namespace)
    if ($Namespace) { kubectl config set-context --current "--namespace=$Namespace" } else { kubectl get namespaces }
}

try {
    kubectl completion powershell | Out-String | Invoke-Expression
    if (${__kubectlCompleterBlock}) { Register-ArgumentCompleter -CommandName 'k' -ScriptBlock ${__kubectlCompleterBlock} }
    Set-PSReadLineKeyHandler -Key Tab -Function MenuComplete
} catch {
    Write-Host "kubectl completion could not be loaded: $_" -ForegroundColor Yellow
}
