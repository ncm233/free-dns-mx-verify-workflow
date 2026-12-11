param(
  [Parameter(Mandatory = $true)]
  [string]$InputFile,
  [string]$OutDir = ".\outputs\mx-verify",
  [int]$Concurrency = 15,
  [int]$TimeoutMs = 3500,
  [int]$Limit = 0
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $Root) { $Root = (Get-Location).Path }
Set-Location $Root

$verifyArgs = @(
  ".\scripts\verify_emails_mx.mjs",
  "--input=$InputFile",
  "--out-dir=$OutDir",
  "--concurrency=$Concurrency",
  "--timeout=$TimeoutMs"
)
if ($Limit -gt 0) {
  $verifyArgs += "--limit=$Limit"
}

& node @verifyArgs
exit $LASTEXITCODE
