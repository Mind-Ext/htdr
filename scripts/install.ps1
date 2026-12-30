# Manual: powershell -File install.ps1 [-Release v0.2.0] [-Target C:\path\to\htdr]
# Updater uses the same installer with a verified local package and a parent PID.
[CmdletBinding()]
param(
    [string]$Source,
    [string]$Sha256,
    [string]$Target = "$env:LOCALAPPDATA\htdr",
    [string]$Release,
    [string]$ReadyFile,
    [int]$WaitPid = 0,
    [switch]$Restart
)
$ErrorActionPreference = 'Stop'
$downloadDir = $null
try {
    $arch = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
    switch ($arch) {
        'AMD64' { $triple = 'x86_64-pc-windows-msvc' }
        'ARM64' { $triple = 'aarch64-pc-windows-msvc' }
        default { throw "Unsupported Windows architecture: $arch. Only x86_64 and ARM64 are supported." }
    }
    if (-not [IO.Path]::IsPathRooted($Target) -or $Target.Contains('"') -or $Target -match "[`r`n]") {
        throw 'Target must be an absolute directory path without quotes or newlines.'
    }
    $Target = [IO.Path]::GetFullPath($Target).TrimEnd('\')
    if ($Target -eq [IO.Path]::GetPathRoot($Target).TrimEnd('\')) { throw 'Cannot install into a drive root.' }
    if ((Test-Path -LiteralPath $Target) -and ((Get-Item -LiteralPath $Target).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Installation target must not be a link or junction.'
    }
    if (-not $Source) {
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
        $base = 'https://github.com/Mind-Ext/htdr'
        if (-not $Release) {
            $latest = Invoke-RestMethod 'https://api.github.com/repos/Mind-Ext/htdr/releases/latest'
            if ($latest.draft -or $latest.prerelease) { throw 'No stable release available.' }
            $Release = $latest.tag_name
        }
        if ($Release -notmatch '^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$') { throw 'Invalid release tag.' }
        $version = $Release -replace '^v', ''
        $asset = "htdr-$version-$triple-setup.exe"
        $downloadDir = Join-Path ([IO.Path]::GetTempPath()) ([Guid]::NewGuid().ToString())
        New-Item -ItemType Directory -Path $downloadDir | Out-Null
        $Source = Join-Path $downloadDir $asset
        $shaFile = Join-Path $downloadDir "$asset.sha256"
        $url = "$base/releases/download/$Release/$asset"
        Invoke-WebRequest -UseBasicParsing $url -OutFile $Source
        Invoke-WebRequest -UseBasicParsing "$url.sha256" -OutFile $shaFile
        $Sha256 = (Get-Content -LiteralPath $shaFile -Raw).Trim()
    }
    if ($Sha256 -cnotmatch '^[a-f0-9]{64}$') { throw 'A SHA-256 digest is required.' }
    if ((Get-FileHash -LiteralPath $Source -Algorithm SHA256).Hash.ToLowerInvariant() -ne $Sha256) {
        throw 'SHA-256 verification failed; installation unchanged.'
    }
    if ($ReadyFile) {
        Set-Content -LiteralPath $ReadyFile -Value 'ready' -Encoding Ascii
    }
    if ($WaitPid -gt 1) {
        $parent = Get-Process -Id $WaitPid -ErrorAction SilentlyContinue
        if ($parent -and -not $parent.WaitForExit(120000)) { throw 'Timed out waiting for htdr to exit.' }
    } elseif ($WaitPid -ne 0) { throw 'Invalid parent PID.' }
    # Do not forcibly kill another tray instance or an independently launched daemon.
    if (Get-Process -Name htdr -ErrorAction SilentlyContinue) { throw 'Quit htdr before installing.' }
    $mutex = New-Object Threading.Mutex($false, 'Local\htdr-install')
    if (-not $mutex.WaitOne(0)) { throw 'Another htdr installation is active.' }
    $backup = $null
    $installStarted = $false
    try {
        if (Test-Path -LiteralPath $Target) {
            $backup = "$Target.backup.$([Guid]::NewGuid().ToString('N'))"
            Copy-Item -LiteralPath $Target -Destination $backup -Recurse
        }
        # NSIS /D must be last and unquoted, even when the directory contains spaces.
        $installStarted = $true
        $installer = Start-Process -FilePath $Source -ArgumentList "/S /D=$Target" -PassThru -Wait
        if ($installer.ExitCode -ne 0) { throw "Installer failed with exit code $($installer.ExitCode)." }
        $executable = Join-Path $Target 'htdr.exe'
        if (-not (Test-Path -LiteralPath $executable)) { throw 'Installer did not create htdr.exe.' }
        $probe = Start-Process -FilePath $executable -ArgumentList '--version' -PassThru -Wait
        if ($probe.ExitCode -ne 0) { throw 'The installed CLI failed its startup check.' }
        $installStarted = $false
        Get-Item -Path "$Target.backup.*" -ErrorAction SilentlyContinue | Where-Object { $_.FullName -ne $backup } | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
        if ($WaitPid -gt 1 -and (Test-Path -LiteralPath $Source)) {
            Remove-Item -LiteralPath $Source -Force -ErrorAction SilentlyContinue
        }
        Write-Output "htdr installed at $Target"
        if ($backup) { Write-Output "Previous files retained at $backup" }
        if ($Restart) { Start-Process -FilePath $executable }
    } catch {
        if ($installStarted -and $backup) {
            if (Test-Path -LiteralPath $Target) {
                Move-Item -LiteralPath $Target -Destination "$Target.failed.$([Guid]::NewGuid().ToString('N'))"
            }
            Move-Item -LiteralPath $backup -Destination $Target
        }
        throw
    } finally {
        $mutex.ReleaseMutex()
        $mutex.Dispose()
    }
} catch {
    $existingExe = Join-Path $Target 'htdr.exe'
    if ($Restart -and (Test-Path -LiteralPath $existingExe)) {
        Start-Process -FilePath $existingExe -ErrorAction SilentlyContinue
    }
    Write-Error $_
    exit 1
} finally {
    if ($downloadDir -and (Test-Path -LiteralPath $downloadDir)) {
        Remove-Item -LiteralPath $downloadDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}
