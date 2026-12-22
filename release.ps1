# FlowGuard release for Codegeist judging.
#
#   powershell -ExecutionPolicy Bypass -File .\release.ps1
#
# Run after setup.ps1 has worked. Deploys the production environment (judges install that one)
# and opens the developer console page where you create the installation link for Devpost.

$ErrorActionPreference = 'Continue'
Set-Location $PSScriptRoot

function Step($text) { Write-Host "`n==> $text" -ForegroundColor Cyan }
function Fail($text) { Write-Host "`n    STOPPED: $text" -ForegroundColor Red; Write-Host "    Copy everything above and paste it to Claude.`n"; exit 1 }

Step 'Running tests'
npm test
if ($LASTEXITCODE -ne 0) { Fail 'Tests failed.' }

Step 'Checking with forge lint'
forge lint -e production
if ($LASTEXITCODE -ne 0) { Fail 'forge lint reports errors.' }

Step 'Deploying to production'
forge deploy --non-interactive -e production
if ($LASTEXITCODE -ne 0) { Fail 'Production deploy failed.' }

Step 'Opening the developer console'
Start-Process 'https://developer.atlassian.com/console/myapps/'

Write-Host "`n==================== NEXT, IN THE BROWSER ====================" -ForegroundColor Green
Write-Host '  1. Open FlowGuard > Distribution.'
Write-Host '  2. Under Distribution controls press Edit, choose Sharing, fill in the required fields, and Save.'
Write-Host '     (Vendor name: your name. Privacy policy: you may link the GitHub README.)'
Write-Host '  3. Copy the Installation link. Paste it into the README and into Devpost.'
Write-Host '  4. Open the link in a private window with a different site to check it installs.'
