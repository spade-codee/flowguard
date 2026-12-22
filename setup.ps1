# FlowGuard one-command setup for Windows.
#
#   powershell -ExecutionPolicy Bypass -File .\setup.ps1
#
# Safe to run again: every step checks whether it is already done.
# It stops only where you must type something yourself (your Atlassian email and API token).

# Native commands are checked through $LASTEXITCODE; 'Continue' avoids Windows PowerShell 5.1 treating stderr as a fatal error.
$ErrorActionPreference = 'Continue'
Set-Location $PSScriptRoot

function Step($text) { Write-Host "`n==> $text" -ForegroundColor Cyan }
function Ok($text)   { Write-Host "    OK  $text" -ForegroundColor Green }
function Fail($text) { Write-Host "`n    STOPPED: $text" -ForegroundColor Red; Write-Host "    Copy everything above and paste it to Claude.`n"; exit 1 }
function Has($cmd)   { [bool](Get-Command $cmd -ErrorAction SilentlyContinue) }
function Run($exe, [string[]]$argv) {
  & $exe @argv
  if ($LASTEXITCODE -ne 0) { Fail "'$exe $($argv -join ' ')' exited with code $LASTEXITCODE" }
}

# 1. Node.js
Step 'Checking Node.js'
if (-not (Has 'node')) { Fail 'Node.js is not installed. Install the LTS from https://nodejs.org, reopen PowerShell, run this again.' }
$major = [int]((node -v).TrimStart('v').Split('.')[0])
if ($major -lt 20) { Fail "Node.js $(node -v) is too old. Install the LTS (22 or newer) from https://nodejs.org." }
Ok "Node.js $(node -v)"

# 2. Dependencies and tests
Step 'Installing dependencies (npm install)'
Run 'npm' @('install', '--no-audit', '--no-fund')
Ok 'Dependencies installed'

Step 'Running the engine tests'
Run 'npm' @('test')
Ok 'All tests pass'

# 3. Forge CLI
Step 'Checking the Forge CLI'
if (-not (Has 'forge')) {
  Run 'npm' @('install', '-g', '@forge/cli')
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
  if (-not (Has 'forge')) { Fail 'Forge CLI installed but not found on PATH. Close PowerShell, open a new one, run this again.' }
}
Ok "Forge CLI $(forge --version)"

# 4. Log in (you type the token yourself)
Step 'Checking your Forge login'
# Answer Forge's first-run analytics question up front, so the login check below cannot hang on a hidden prompt.
forge settings set usage-analytics false *> $null
forge whoami *> $null
if ($LASTEXITCODE -ne 0) {
  Write-Host '    You need an Atlassian API token. Create one here (opening now):' -ForegroundColor Yellow
  Write-Host '    https://id.atlassian.com/manage-profile/security/api-tokens' -ForegroundColor Yellow
  Start-Process 'https://id.atlassian.com/manage-profile/security/api-tokens'
  Write-Host '    Then type your email and paste the token below. Never paste it into a chat.' -ForegroundColor Yellow
  Run 'forge' @('login')
}
Ok "Logged in as: $(forge whoami 2>$null | Select-Object -First 1)"

# 5. Register the app (writes your real app id into manifest.yml)
Step 'Registering the app'
if (Select-String -Path 'manifest.yml' -Pattern 'REPLACE-WITH-forge-register' -Quiet) {
  Run 'forge' @('register', 'FlowGuard', '--accept-terms')
  Ok 'Registered. manifest.yml now has your app id.'
  if (Has 'git') {
    git add manifest.yml
    git commit -m 'Register FlowGuard app with Forge' | Out-Null
    git push
    if ($LASTEXITCODE -eq 0) { Ok 'Pushed the new app id to GitHub' } else { Write-Host '    (git push failed; push later, it is not blocking)' -ForegroundColor Yellow }
  }
} else {
  Ok 'Already registered'
}

# 6. Lint
Step 'Checking the manifest and code (forge lint)'
forge lint
if ($LASTEXITCODE -ne 0) {
  Write-Host '    Trying automatic fixes (forge lint --fix)...' -ForegroundColor Yellow
  forge lint --fix
  forge lint
  if ($LASTEXITCODE -ne 0) { Fail 'forge lint still reports errors.' }
}
Ok 'Lint passed'

# 7. Demo site with Rovo
Step 'Demo site'
$answer = Read-Host '    Do you already have a Forge demo site? (y/n)'
if ($answer -notmatch '^[Yy]') {
  Write-Host '    Provisioning a demo site (includes Rovo). This can take a few minutes...' -ForegroundColor Yellow
  Run 'forge' @('site', 'provision')
}
Ok 'Demo site ready'

# 8. Deploy and install
Step 'Deploying to the development environment'
Run 'forge' @('deploy', '--non-interactive', '-e', 'development')
Ok 'Deployed'

Step 'Installing on your demo site (Jira)'
forge install --demo-site --product Jira --confirm-scopes --non-interactive
if ($LASTEXITCODE -ne 0) {
  Write-Host '    Install failed or the app is already installed. Trying an upgrade instead...' -ForegroundColor Yellow
  forge install --demo-site --product Jira --upgrade --confirm-scopes --non-interactive
  if ($LASTEXITCODE -ne 0) { Fail 'Could not install on the demo site.' }
}
Ok 'Installed'

Write-Host "`n==================== DONE ====================" -ForegroundColor Green
Write-Host 'Next:'
Write-Host '  1. Open your demo site > Settings (gear) > Apps > FlowGuard, press "Try the sample workflow".'
Write-Host '  2. Build the broken workflow (README, about 10 minutes), then pick your project and press Scan.'
Write-Host '  3. While editing code, run "forge tunnel" to see changes without redeploying.'
Write-Host '  4. Tell Claude it worked, or paste any error.'
