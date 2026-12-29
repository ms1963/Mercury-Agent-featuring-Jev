# Real winget and Scoop commands on Windows, used by the workflow "Packages":
#   pwsh packaging/windows/ci-test.ps1 -Zip dist\mercury-agent-v6.3.0-windows-x64.zip
#
# For winget and then for Scoop: install, use Mercury through the PATH, upgrade to a copy with a higher version,
# uninstall, and check that the data in %USERPROFILE%\.mercury stays. The packages come from a local web server.
param([Parameter(Mandatory = $true)][string]$Zip)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$Repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$Work = Join-Path $env:RUNNER_TEMP 'mercury-packages'
$Url = 'http://127.0.0.1:8765'
New-Item -ItemType Directory -Force $Work | Out-Null

function Step($text) { Write-Host "`n==> $text" -ForegroundColor Cyan }
function Run([string]$what, [scriptblock]$command) { & $command; if ($LASTEXITCODE -ne 0) { throw "$what failed with exit code $LASTEXITCODE" } }
function Update-Path { $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User') }
function Test-Version([string]$version) {
  $v = (mercury --version | Out-String).Trim()
  if ($v -ne "mercury $version") { throw "expected version $version, got: $v" }
  Write-Host "$v, $((Get-Command mercury).Source)"
}

# What a new user does, and what the launcher has to pass on.
function Test-Mercury([string]$manager) {
  Run 'mercury setup' { mercury setup --username tester --password ci-test-123 --provider ollama --model ollama/llama3.1 --execution isolated | Out-Null }
  $doctor = mercury doctor | Out-String
  if ($doctor -notmatch "installed with: $manager") { throw "doctor does not name ${manager}: $doctor" }
  $update = mercury update | Out-String
  Write-Host $update
  if ($update -notmatch "(?m)^\s+$manager (upgrade|update)") { throw 'mercury update shows no command' }
  mercury no-such-command *> $null
  if ($LASTEXITCODE -eq 0) { throw 'an unknown command returned exit code 0 through the launcher' }
  $in = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":1,"clientCapabilities":{}}}'
  $out = $in | mercury acp serve | Out-String
  if ($out -notmatch '"id":1') { throw "mercury acp serve does not answer through a pipe: $out" }
  Write-Host 'Pipes and exit codes work'

  # With redirected output Start-Process starts the program directly, like a terminal. Without, it goes through the
  # Windows shell, which can stop at a question about unsigned files from the internet that nobody sees here.
  $exe = (Get-Command mercury).Source
  $zone = Get-Content $exe -Stream Zone.Identifier -ErrorAction SilentlyContinue
  Write-Host "Mark of the web on ${exe}: $(if ($zone) { $zone -join ' ' } else { 'none' })"
  $server = Start-Process $exe -ArgumentList 'serve', '--host', '127.0.0.1', '--port', '3999' -PassThru -RedirectStandardOutput (Join-Path $Work 'serve.out') -RedirectStandardError (Join-Path $Work 'serve.err')
  $health = $null
  foreach ($i in 1..60) { try { $health = Invoke-RestMethod http://127.0.0.1:3999/health -TimeoutSec 5; break } catch { Start-Sleep -Milliseconds 500 } }
  if (-not $health.ok) { Get-Content (Join-Path $Work 'serve.out'), (Join-Path $Work 'serve.err') | Out-Host; throw 'the server does not answer' }
  if ((Invoke-WebRequest http://127.0.0.1:3999/ -UseBasicParsing -TimeoutSec 20).Content -notmatch '<title>') { throw 'no web interface' }
  # Ending the launcher must end Node.js too: its files would stay in use otherwise, and an upgrade would fail.
  Stop-Process -Id $server.Id -Force
  Start-Sleep -Seconds 2
  if (Get-NetTCPConnection -LocalPort 3999 -State Listen -ErrorAction SilentlyContinue) { throw 'Node.js is still running after the launcher ended' }
  Write-Host "Mercury $($health.version) works"
}

Step 'A copy of the package with a higher version'
if ((Split-Path $Zip -Leaf) -notmatch '^mercury-agent-v(\d+\.\d+)\.(\d+)-windows-x64\.zip$') { throw "unexpected file name $Zip" }
$Old = "$($Matches[1]).$($Matches[2])"
$New = "$($Matches[1]).$([int]$Matches[2] + 1)"
$serve = Join-Path $Work 'serve'
New-Item -ItemType Directory -Force $serve | Out-Null
Copy-Item $Zip $serve
Add-Type -AssemblyName System.IO.Compression.FileSystem
$copy = Join-Path $serve "mercury-agent-v$New-windows-x64.zip"
Copy-Item $Zip $copy
$archive = [IO.Compression.ZipFile]::Open($copy, 'Update')
foreach ($entry in @($archive.Entries | Where-Object { $_.FullName -match '^app[\\/](node_modules[\\/]@mercury[\\/][^\\/]+[\\/])?package\.json$' })) {
  $reader = [IO.StreamReader]::new($entry.Open()); $text = $reader.ReadToEnd(); $reader.Dispose()
  $name = $entry.FullName; $entry.Delete()
  $writer = [IO.StreamWriter]::new($archive.CreateEntry($name).Open()); $writer.Write($text.Replace("""version"": ""$Old""", """version"": ""$New""")); $writer.Dispose()
}
$archive.Dispose()
$web = Start-Process python -ArgumentList '-m', 'http.server', '8765', '--bind', '127.0.0.1', '--directory', $serve -PassThru -WindowStyle Hidden
Start-Sleep -Seconds 2
$manifests = @{}
foreach ($v in $Old, $New) {
  $manifests[$v] = Join-Path $Work $v
  $file = "mercury-agent-v$v-windows-x64.zip"
  Run 'package-manifests.mjs' { node (Join-Path $Repo 'scripts\package-manifests.mjs') $v --only 'scoop,winget' --zip (Join-Path $serve $file) --zip-url "$Url/$file" --winget (Join-Path $manifests[$v] 'winget') --scoop (Join-Path $manifests[$v] 'mercury-agent.json') }
}
$keep = Join-Path $env:USERPROFILE '.mercury\ci-keep.txt'
New-Item -ItemType Directory -Force (Split-Path $keep) | Out-Null
Set-Content $keep 'keep'

function Get-WingetVersion { [version]((winget --version).Trim().TrimStart('v') -replace '-.*$', '') }
Step "winget $(winget --version)"
if ((Get-WingetVersion) -lt [version]'1.28.0') {
  Write-Host 'This winget cannot read manifests of schema 1.28.0 yet: updating it'
  Set-PSRepository -Name PSGallery -InstallationPolicy Trusted
  Install-Module Microsoft.WinGet.Client -Force -Scope CurrentUser -AllowClobber -Repository PSGallery
  Import-Module Microsoft.WinGet.Client
  try { Repair-WinGetPackageManager -Latest -Force } catch { Write-Host "Repair-WinGetPackageManager: $($_.Exception.Message)" }
  Update-Path
  if ((Get-WingetVersion) -lt [version]'1.28.0') { throw "winget is still $(winget --version)" }
}
$quiet = @('--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity')
foreach ($v in $Old, $New) { Run 'winget validate' { winget validate --manifest (Join-Path $manifests[$v] 'winget') --disable-interactivity } }
Run 'winget settings' { winget settings --enable LocalManifestFiles }
Run 'winget install' { winget install --manifest (Join-Path $manifests[$Old] 'winget') @quiet }
Update-Path
Test-Version $Old
Test-Mercury 'winget'
Run 'winget upgrade' { winget upgrade --manifest (Join-Path $manifests[$New] 'winget') @quiet }
Update-Path
Test-Version $New
$folder = Split-Path (Get-Command mercury).Source
Run 'winget uninstall' { winget uninstall --manifest (Join-Path $manifests[$New] 'winget') --disable-interactivity --accept-source-agreements }
Update-Path
if (Get-Command mercury -ErrorAction SilentlyContinue) { throw 'mercury is still on the PATH' }
if (Test-Path $folder) { throw "the package folder is still there: $folder" }

Step 'Scoop'
Invoke-Expression "& {$(Invoke-RestMethod https://get.scoop.sh)} -RunAsAdmin"
Update-Path
$bucket = Join-Path $Work 'bucket-repo'
New-Item -ItemType Directory -Force (Join-Path $bucket 'bucket') | Out-Null
Copy-Item (Join-Path $manifests[$Old] 'mercury-agent.json') (Join-Path $bucket 'bucket')
$git = @('-C', $bucket, '-c', 'user.name=ci', '-c', 'user.email=ci@example.invalid', '-c', 'core.autocrlf=false')
Run 'git' { git -C $bucket init -q; git @git add .; git @git commit -qm $Old }
scoop bucket add mercury "file:///$($bucket.Replace('\', '/'))" # Scoop accepts only addresses, not folders
scoop install mercury/mercury-agent
Update-Path
Test-Version $Old
Test-Mercury 'scoop'
Copy-Item -Force (Join-Path $manifests[$New] 'mercury-agent.json') (Join-Path $bucket 'bucket')
(Get-Item (Join-Path $bucket 'bucket\mercury-agent.json')).LastWriteTime = Get-Date # same size and time: git would see no change
Run 'git' { git @git commit -qam $New }
scoop update
scoop update mercury-agent
Test-Version $New
scoop uninstall mercury-agent
if (Get-Command mercury -ErrorAction SilentlyContinue) { throw 'mercury is still on the PATH' }

if (-not (Test-Path $keep)) { throw 'the data in %USERPROFILE%\.mercury is gone' }
Remove-Item $keep
Stop-Process -Id $web.Id -Force -ErrorAction SilentlyContinue
Write-Host "`nWINDOWS PACKAGE TEST PASSED" -ForegroundColor Green
exit 0
