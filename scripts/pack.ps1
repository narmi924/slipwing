# Packs the slipwing command, its skill and the two Windows x64 programs into an installable npm tarball.
# Usage: pwsh scripts/pack.ps1 [-DesktopRepo ..\agent-desktop] [-BrowserRepo ..\agent-browser] [-Out dist]
#                              [-DesktopExe PATH] [-BrowserExe PATH]
# Build both forks with Cargo (Visual Studio C++ build tools required) or pass their release binaries.
# Both binaries must include the MSVC runtime so a clean Windows install can start them.
param(
    [string]$DesktopRepo = (Join-Path (Split-Path -Parent $PSScriptRoot) '..\agent-desktop'),
    [string]$BrowserRepo = (Join-Path (Split-Path -Parent $PSScriptRoot) '..\agent-browser'),
    [string]$Out = (Join-Path (Split-Path -Parent $PSScriptRoot) 'dist'),
    [string]$DesktopExe,
    [string]$BrowserExe
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$DesktopRepo = (Resolve-Path $DesktopRepo).Path
$BrowserRepo = (Resolve-Path $BrowserRepo).Path
$bundle = Get-Content (Join-Path $repo 'bundle.json') -Raw | ConvertFrom-Json
& node (Join-Path $PSScriptRoot 'update-bundle-bases.js') --check --desktop-repo $DesktopRepo --browser-repo $BrowserRepo
if ($LASTEXITCODE -ne 0) { throw 'The engine checkouts must match bundle.json before packing.' }

function Find-VcVars {
    @('C:\Program Files\Microsoft Visual Studio', 'C:\Program Files (x86)\Microsoft Visual Studio') |
        Where-Object { Test-Path $_ } |
        ForEach-Object { Get-ChildItem $_ -Directory | ForEach-Object { Get-ChildItem $_.FullName -Directory } } |
        ForEach-Object { Join-Path $_.FullName 'VC\Auxiliary\Build\vcvars64.bat' } |
        Where-Object { Test-Path $_ } | Select-Object -First 1
}

function Build-Release([string]$directory, [string]$manifest, [string]$package) {
    $vcvars = Find-VcVars
    if (-not $vcvars) { throw 'Visual Studio C++ build tools were not found; pass -DesktopExe and -BrowserExe instead.' }
    $env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
    $what = if ($package) { "-p $package" } else { '' }
    # agent-desktop already requests static linking in .cargo/config.toml.
    $flags = if (!$package) { 'set "CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUSTFLAGS=-C target-feature=+crt-static" && ' } else { '' }
    & cmd.exe /d /c "cd /d `"$directory`" && call `"$vcvars`" >nul 2>&1 && ${flags}cargo build --release --locked --manifest-path `"$manifest`" $what"
    if ($LASTEXITCODE -ne 0) { throw "cargo build failed for $manifest" }
}

if (-not $DesktopExe) {
    Build-Release $DesktopRepo (Join-Path $DesktopRepo 'Cargo.toml') 'agent-desktop'
    $DesktopExe = Join-Path $DesktopRepo 'target\release\agent-desktop.exe'
}
if (-not $BrowserExe) {
    # Cargo embeds packages/dashboard/out. A Rust-only build puts a placeholder there.
    Push-Location -LiteralPath $BrowserRepo
    try {
        & pnpm.cmd install --frozen-lockfile --filter dashboard --ignore-scripts --prefer-offline
        if ($LASTEXITCODE -ne 0) { throw 'Could not install the dashboard dependencies.' }
        & pnpm.cmd --filter dashboard run build
        if ($LASTEXITCODE -ne 0) { throw 'Could not build the browser dashboard.' }
    } finally {
        Pop-Location
    }
    Build-Release $BrowserRepo (Join-Path $BrowserRepo 'cli\Cargo.toml') ''
    $BrowserExe = Join-Path $BrowserRepo 'cli\target\release\agent-browser.exe'
}
$sources = @{ 'agent-desktop' = (Join-Path $DesktopRepo 'src\main.rs'); 'agent-browser' = (Join-Path $BrowserRepo 'cli\src\main.rs') }
$programs = @{ 'agent-desktop' = $DesktopExe; 'agent-browser' = $BrowserExe }
foreach ($name in $programs.Keys) {
    $exe = $programs[$name]
    & (Join-Path $DesktopRepo 'scripts\check-windows-crt-imports.ps1') -Binary $exe
    if ($LASTEXITCODE -ne 0) { throw "Rebuild $name with the static MSVC runtime before packing." }
    if ($name -eq 'agent-browser' -and [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($exe)).Contains('Dashboard not built. Run:')) {
        throw 'The browser has a placeholder dashboard. Run pack.ps1 without -BrowserExe to rebuild it.'
    }
    $reported = (& $exe --version | Out-String).Trim()
    $expected = $name + ' ' + $bundle.upstream.$name.tag.Substring(1) + '+slipwing.' + $bundle.windowsBuild
    if ($LASTEXITCODE -ne 0 -or $reported -cne $expected) { throw "$exe reports '$reported'. Expected '$expected'." }
    # Two worktrees can report the same version. Cargo records the binary's source in its sibling .d file.
    $deps = [IO.Path]::ChangeExtension($exe, '.d')
    if (Test-Path -LiteralPath $deps) {
        $inputs = (Get-Content -LiteralPath $deps -Raw).Replace('\ ', ' ').Replace('/', '\')
        if (!$inputs.Contains($sources[$name], [StringComparison]::OrdinalIgnoreCase)) {
            throw "$exe was built from a different checkout. Expected $($sources[$name])."
        }
    }
}

$null = New-Item -ItemType Directory -Force -Path $Out
$Out = (Resolve-Path -LiteralPath $Out).Path
$stage = Join-Path $repo ('tmp\pack-' + [IO.Path]::GetRandomFileName())
$bin = New-Item -ItemType Directory -Path (Join-Path $stage 'bin')
$browserBin = New-Item -ItemType Directory -Path (Join-Path $stage 'browser\bin')
$scripts = New-Item -ItemType Directory -Path (Join-Path $stage 'scripts')

Copy-Item -LiteralPath $DesktopExe -Destination (Join-Path $bin.FullName 'agent-desktop-win32-x64.exe')
Copy-Item -LiteralPath $BrowserExe -Destination (Join-Path $browserBin.FullName 'agent-browser-win32-x64.exe')
Copy-Item -LiteralPath (Join-Path $repo 'bin\workflow.js') -Destination $bin.FullName
Copy-Item -LiteralPath (Join-Path $repo 'scripts\initialize-state.ps1') -Destination $scripts.FullName
foreach ($file in 'lib', 'skills', 'bundle.json', 'LICENSE', 'NOTICE') {
    Copy-Item -LiteralPath (Join-Path $repo $file) -Destination $stage -Recurse
}

$repoUrl = 'https://github.com/narmi924/slipwing'
$raw = 'https://raw.githubusercontent.com/narmi924/slipwing/main/'
$readme = [IO.File]::ReadAllText((Join-Path $repo 'README.md'))
$readme = [regex]::Replace($readme, '(?m)^https://github\.com/user-attachments/assets/\S+\r?$',
    '[![Watch the 25-second demo](' + $raw + 'assets/Videos/slipwing-en.jpg)](' + $repoUrl + '#readme)')
$readme = $readme.Replace('](assets/slipwing-architecture.svg)', '](' + $raw + 'assets/slipwing-architecture.png)')
$readme = $readme.Replace('](assets/', '](' + $raw + 'assets/')
$readme = $readme.Replace('src="assets/', 'src="' + $raw + 'assets/')
$readme = $readme.Replace('](README.zh-CN.md)', '](' + $repoUrl + '/blob/main/README.zh-CN.md)')
$readme = $readme.Replace('](README.md)', '](' + $repoUrl + '#readme)')
$readme = $readme.Replace('href="README.zh-CN.md"', 'href="' + $repoUrl + '/blob/main/README.zh-CN.md"')
$readme = $readme.Replace('href="README.md"', 'href="' + $repoUrl + '#readme"')
[IO.File]::WriteAllText((Join-Path $stage 'README.md'), $readme)

$browser = Split-Path -Parent $browserBin.FullName
foreach ($file in 'skill-data', 'skills', 'LICENSE') {
    Copy-Item -LiteralPath (Join-Path $BrowserRepo $file) -Destination $browser -Recurse
}
Copy-Item -Path (Join-Path $BrowserRepo 'cli\src\native\a11y\LICENSE-axe-core*.txt') -Destination $browser

$manifest = [ordered]@{
    name = 'slipwing'
    version = $bundle.version
    mcpName = 'io.github.narmi924/slipwing'
    description = 'Let any AI agent work in your Windows apps and browser in the background. A Windows build of agent-desktop and agent-browser.'
    license = 'Apache-2.0'
    repository = 'github:narmi924/slipwing'
    homepage = $repoUrl + '#readme'
    keywords = @('windows', 'ai-agent', 'computer-use', 'desktop-automation', 'browser-automation', 'ui-automation', 'mcp', 'agent-skills')
    bin = @{ slipwing = 'bin/workflow.js' }
    engines = @{ node = '>=22.13' }
    os = @('win32')
    cpu = @('x64')
    scripts = @{ postinstall = 'node bin/workflow.js skill --install' }
}
[IO.File]::WriteAllText((Join-Path $stage 'package.json'), ($manifest | ConvertTo-Json -Depth 4))
& npm.cmd pack $stage --pack-destination $Out --silent
if ($LASTEXITCODE -ne 0) { throw 'Could not pack Slipwing.' }
Remove-Item -LiteralPath $stage -Recurse
