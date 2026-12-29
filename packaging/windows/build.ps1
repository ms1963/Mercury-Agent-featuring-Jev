# Build mercury-agent-v<version>-windows-x64.zip, the package winget and Scoop install:
#   pwsh packaging/windows/build.ps1 -PackageTgz mercury-agent-jev-6.3.0.tgz -OutDir dist
#
# Contents:  mercury.exe   the launcher, compiled here from MercuryLauncher.cs
#            node\         the official Node.js for Windows with npm and npx (SHA-256 checked)
#            app\          the npm package with its dependencies (JavaScript only)
# Nothing needs administrator rights; settings and data are in %USERPROFILE%\.mercury.
param(
  [Parameter(Mandatory = $true)][string]$PackageTgz,
  [Parameter(Mandatory = $true)][string]$OutDir
)
$NodeVersion = '26.15.1'
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$dist = "https://nodejs.org/dist/v$NodeVersion"
$name = "node-v$NodeVersion-win-x64"

$work = Join-Path ([IO.Path]::GetTempPath()) ('mp' + [Guid]::NewGuid().ToString('N').Substring(0, 6))
$stage = Join-Path $work 's'
New-Item -ItemType Directory -Force -Path $stage, $OutDir | Out-Null
try {
  Write-Host "==> Node.js $NodeVersion"
  Invoke-WebRequest "$dist/SHASUMS256.txt" -OutFile (Join-Path $work 'sums.txt') -UseBasicParsing
  $line = Get-Content (Join-Path $work 'sums.txt') | Where-Object { $_ -match "\s$([regex]::Escape($name))\.zip$" }
  if (-not $line) { throw "nodejs.org has no $name.zip" }
  $nodeZip = Join-Path $work 'node.zip'
  Invoke-WebRequest "$dist/$name.zip" -OutFile $nodeZip -UseBasicParsing
  $got = (Get-FileHash -Algorithm SHA256 $nodeZip).Hash.ToLowerInvariant()
  if ($got -ne ($line -split '\s+')[0]) { throw "wrong checksum for ${name}.zip: $got" }
  Expand-Archive $nodeZip -DestinationPath $work
  New-Item -ItemType Directory (Join-Path $stage 'node\node_modules') | Out-Null
  foreach ($f in 'node.exe', 'LICENSE', 'npm', 'npm.cmd', 'npx', 'npx.cmd') { Copy-Item (Join-Path $work "$name\$f") (Join-Path $stage 'node') }
  Copy-Item -Recurse (Join-Path $work "$name\node_modules\npm") (Join-Path $stage 'node\node_modules\npm')

  Write-Host '==> Mercury with its dependencies'
  tar -xzf $PackageTgz -C $work
  if ($LASTEXITCODE -ne 0) { throw "could not unpack $PackageTgz" }
  $app = Join-Path $stage 'app'
  Move-Item (Join-Path $work 'package') $app
  Push-Location $app
  npm install --omit=dev --ignore-scripts --no-audit --no-fund --no-package-lock --loglevel=error
  $code = $LASTEXITCODE
  Pop-Location
  if ($code -ne 0) { throw 'npm install failed' }
  if (Get-ChildItem $app -Recurse -Filter '*.node') { throw 'a dependency contains compiled code' }
  $version = (Get-Content (Join-Path $app 'package.json') -Raw | ConvertFrom-Json).version
  [IO.File]::WriteAllText((Join-Path $app 'install-channel.json'), '{"channel":"windows-zip"}')

  Write-Host '==> mercury.exe'
  $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
  $source = Join-Path $work 'MercuryLauncher.cs'
  $code = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'MercuryLauncher.cs')).Replace('@VERSION@', $version)
  [IO.File]::WriteAllText($source, $code, [Text.Encoding]::UTF8) # with a byte order mark, which csc needs
  & $csc /nologo /optimize+ /target:exe /platform:anycpu "/out:$(Join-Path $stage 'mercury.exe')" $source
  if ($LASTEXITCODE -ne 0) { throw 'the launcher does not compile' }

  Copy-Item (Join-Path $app 'LICENSE') (Join-Path $stage 'LICENSE')
  $readme = @"
Mercury Agent $version for Windows (x64)
https://github.com/ms1963/Mercury-Agent-featuring-Jev

First steps, in a terminal in this folder:
  .\mercury.exe setup     create your administrator and choose a model
  .\mercury.exe serve     start Mercury, then open http://localhost:3000

Settings, keys and memory are kept in %USERPROFILE%\.mercury, not in this folder.
Mercury has the MIT licence (LICENSE), Node.js $NodeVersion its own (node\LICENSE).
The files are not signed: Windows may warn when mercury.exe starts for the first time.
"@
  [IO.File]::WriteAllText((Join-Path $stage 'README.txt'), $readme, [Text.Encoding]::UTF8)

  $env:MERCURY_HOME = Join-Path $work 'home'
  $v = (& (Join-Path $stage 'mercury.exe') --version | Out-String).Trim()
  Remove-Item Env:MERCURY_HOME
  if ($v -ne "mercury $version") { throw "mercury.exe does not start correctly: $v" }

  # winget unpacks to %LOCALAPPDATA%\Microsoft\WinGet\Packages\ms1963.MercuryAgent_Microsoft.Winget.Source_8wekyb3d8bbwe\:
  # with a user name of 20 letters 128 characters, so that the limit of Windows (259) leaves 131 for the paths in the zip.
  $longest = Get-ChildItem $stage -Recurse -File | ForEach-Object { $_.FullName.Substring($stage.Length + 1) } | Sort-Object Length | Select-Object -Last 1
  Write-Host "Longest path in the zip: $($longest.Length) characters ($longest)"
  if ($longest.Length -gt 131) { throw 'this path is too long for Windows' }

  $zip = Join-Path (Resolve-Path $OutDir) "mercury-agent-v$version-windows-x64.zip"
  if (Test-Path $zip) { Remove-Item $zip }
  # winget refuses a zip in which a compressed file is larger than the file itself, so very small files that do
  # not get smaller are stored as they are ("Archive scan detected malware", CVE-2018-18384).
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $archive = [IO.Compression.ZipFile]::Open($zip, 'Create')
  foreach ($file in Get-ChildItem $stage -Recurse -File -Force) {
    $level = [IO.Compression.CompressionLevel]::Optimal
    if ($file.Length -lt 1024) {
      $bytes = [IO.File]::ReadAllBytes($file.FullName)
      $memory = [IO.MemoryStream]::new()
      $deflate = [IO.Compression.DeflateStream]::new($memory, $level, $true)
      $deflate.Write($bytes, 0, $bytes.Length)
      $deflate.Dispose()
      if ($memory.Length -ge $bytes.Length) { $level = [IO.Compression.CompressionLevel]::NoCompression }
    }
    $entry = $file.FullName.Substring($stage.Length + 1).Replace('\', '/')
    [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $file.FullName, $entry, $level) | Out-Null
  }
  $archive.Dispose()
  Write-Host "$zip  $((Get-FileHash -Algorithm SHA256 $zip).Hash.ToLowerInvariant())"
}
finally { Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue }
