param(
    [string]$DepsZip = '',
    [string]$DepsUrl = 'https://github.com/0mamiis/lanettirr/releases/latest/download/cs-host-deps.zip',
    [switch]$SkipWinget,
    [switch]$SkipHashCheck,
    [switch]$AutoStart,
    [switch]$NoAutoStart,
    [switch]$NoPrompt
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
} catch {
}

$ExpectedSha256 = '260A9EE198FDDA6A02853A6ADA1866C01887C44F5A346981E6C9321120477D7E'
$Root = Split-Path -Parent $PSScriptRoot

Write-Host '=== Lanettirr Nuvio Hub Kurulumu ===' -ForegroundColor Cyan
Write-Host ('Klasor: ' + $Root)

# 1. ZIP indirmesi sonrasi Mark-of-the-Web kilitlerini kaldir
try {
    Get-ChildItem -Path $Root -Recurse -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue
} catch {
}

function Find-Jdk21Home {
    $roots = @(
        'C:\Program Files\Eclipse Adoptium',
        'C:\Program Files\Microsoft',
        'C:\Program Files\Java',
        'C:\Program Files\AdoptOpenJDK'
    )
    foreach ($r in $roots) {
        if (Test-Path -LiteralPath $r) {
            $dirs = Get-ChildItem -LiteralPath $r -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^jdk-(2[1-9]|[3-9][0-9])' } | Sort-Object Name -Descending
            foreach ($d in $dirs) {
                $javaExe = Join-Path $d.FullName 'bin\java.exe'
                if (Test-Path -LiteralPath $javaExe) {
                    return $d.FullName
                }
            }
        }
    }
    return $null
}

function Refresh-EnvPath {
    $parts = New-Object System.Collections.Generic.List[string]
    foreach ($scope in @('Machine', 'User')) {
        $val = [Environment]::GetEnvironmentVariable('Path', $scope)
        if (-not [string]::IsNullOrWhiteSpace($val)) {
            foreach ($p in ($val -split ';')) {
                if (-not [string]::IsNullOrWhiteSpace($p)) {
                    $parts.Add($p.Trim())
                }
            }
        }
    }

    $extra = @(
        'C:\Program Files\nodejs',
        (Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Links')
    )
    $jdkHome = Find-Jdk21Home
    if ($jdkHome) {
        $env:JAVA_HOME = $jdkHome
        $extra += (Join-Path $jdkHome 'bin')
    } else {
        $sysJava = [Environment]::GetEnvironmentVariable('JAVA_HOME', 'Machine')
        if (-not $sysJava) {
            $sysJava = [Environment]::GetEnvironmentVariable('JAVA_HOME', 'User')
        }
        if ($sysJava -and (Test-Path -LiteralPath (Join-Path $sysJava 'bin\java.exe'))) {
            $env:JAVA_HOME = $sysJava
            $extra += (Join-Path $sysJava 'bin')
        }
    }

    foreach ($e in $extra) {
        if ($e -and (Test-Path -LiteralPath $e)) {
            $parts.Add($e)
        }
    }

    $seen = @{
    }
    $unique = New-Object System.Collections.Generic.List[string]
    foreach ($p in $parts) {
        $key = $p.TrimEnd('\').ToLowerInvariant()
        if ($key -and (-not $seen.ContainsKey($key))) {
            $seen[$key] = $true
            $unique.Add($p)
        }
    }
    $env:Path = ($unique -join ';')
}

function Test-NodeReady {
    $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
    if (-not $cmd) { return $false }
    try {
        $v = (& $cmd.Source -v 2>$null).Trim()
        if ($v -match '^v(\d+)') {
            return ([int]$Matches[1] -ge 18)
        }
    } catch {
    }
    return $false
}

function Test-Java21Ready {
    $candidates = New-Object System.Collections.Generic.List[string]
    if ($env:JAVA_HOME) {
        $candidates.Add((Join-Path $env:JAVA_HOME 'bin\java.exe'))
    }
    $cmd = Get-Command java.exe -ErrorAction SilentlyContinue
    if ($cmd) { $candidates.Add($cmd.Source) }
    $jdk = Find-Jdk21Home
    if ($jdk) { $candidates.Add((Join-Path $jdk 'bin\java.exe')) }

    foreach ($exe in $candidates) {
        if ($exe -and (Test-Path -LiteralPath $exe)) {
            $prevEap = $ErrorActionPreference
            try {
                $ErrorActionPreference = 'Continue'
                $out = (& $exe -version 2>&1) -join ' '
                if ($out -match 'version "(\d+)') {
                    if ([int]$Matches[1] -ge 21) {
                        return $true
                    }
                }
            } catch {
            } finally {
                $ErrorActionPreference = $prevEap
            }
        }
    }
    return $false
}

function Test-FfmpegReady {
    if (Get-Command ffmpeg.exe -ErrorAction SilentlyContinue) { return $true }
    $link = Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Links\ffmpeg.exe'
    if (Test-Path -LiteralPath $link) { return $true }
    $pkgRoot = Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Packages'
    if (Test-Path -LiteralPath $pkgRoot) {
        $found = Get-ChildItem -Path $pkgRoot -Filter 'ffmpeg.exe' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($found) { return $true }
    }
    return $false
}

function Install-WithWinget {
    param([string]$PackageId, [string]$Label)
    $wg = Get-Command winget.exe -ErrorAction SilentlyContinue
    if (-not $wg) {
        throw ($Label + ' is missing and winget was not found. Please install it manually and re-run install.bat.')
    }
    Write-Host ('[winget] ' + $Label + ' kuruluyor (' + $PackageId + ')...') -ForegroundColor Yellow
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        & $wg.Source install --id $PackageId -e --accept-package-agreements --accept-source-agreements --silent --disable-interactivity
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prevEap
    }
    # 0 = kuruldu, -1978335189 / -1978335135 = zaten kurulu / guncelleme yok
    if (($code -ne 0) -and ($code -ne -1978335189) -and ($code -ne -1978335135)) {
        Write-Warning ('winget cikis kodu ' + $code + ' (' + $PackageId + '). Arac kontrol ediliyor...')
    }
    Refresh-EnvPath
}

function Install-NpmDir {
    param([string]$DirPath, [string]$Label)
    Write-Host ('[npm] ' + $Label + ' paketleri kuruluyor...') -ForegroundColor Cyan
    $npmCmd = Get-Command npm.cmd -ErrorAction SilentlyContinue
    if (-not $npmCmd) {
        $npmCmd = Get-Command npm -ErrorAction SilentlyContinue
    }
    if (-not $npmCmd) {
        throw 'npm not found. After installing Node.js, open a new window and run install.bat.'
    }
    $lockFile = Join-Path $DirPath 'package-lock.json'
    Push-Location -LiteralPath $DirPath
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        if (Test-Path -LiteralPath $lockFile) {
            & $npmCmd.Source ci --no-audit --no-fund
            if ($LASTEXITCODE -ne 0) {
                Write-Warning ('npm ci basarisiz oldu (' + $Label + '), npm install ile deneniyor...')
                & $npmCmd.Source install --no-audit --no-fund
                if ($LASTEXITCODE -ne 0) {
                    throw ('npm install basarisiz: ' + $Label)
                }
            }
        } else {
            & $npmCmd.Source install --no-audit --no-fund
            if ($LASTEXITCODE -ne 0) {
                throw ('npm install basarisiz: ' + $Label)
            }
        }
    } finally {
        $ErrorActionPreference = $prevEap
        Pop-Location
    }
}

Refresh-EnvPath

# 2. Sistem araclari (Node.js 18+, Java 21+, FFmpeg)
if (-not (Test-NodeReady)) {
    if ($SkipWinget) { throw 'Node.js 18+ bulunamadi (-SkipWinget aktif).' }
    Install-WithWinget -PackageId 'OpenJS.NodeJS.LTS' -Label 'Node.js LTS'
    if (-not (Test-NodeReady)) { throw 'Node.js 18+ kurulumu dogrulanamadi.' }
} else {
    Write-Host '[OK] Node.js hazir.' -ForegroundColor Green
}

if (-not (Test-Java21Ready)) {
    if ($SkipWinget) { throw 'Java 21+ bulunamadi (-SkipWinget aktif).' }
    Install-WithWinget -PackageId 'EclipseAdoptium.Temurin.21.JDK' -Label 'Eclipse Temurin JDK 21'
    if (-not (Test-Java21Ready)) { throw 'Java 21+ kurulumu dogrulanamadi.' }
} else {
    Write-Host '[OK] Java 21+ hazir.' -ForegroundColor Green
}

if (-not (Test-FfmpegReady)) {
    if ($SkipWinget) { throw 'FFmpeg bulunamadi (-SkipWinget aktif).' }
    Install-WithWinget -PackageId 'Gyan.FFmpeg' -Label 'FFmpeg'
    if (-not (Test-FfmpegReady)) { throw 'FFmpeg kurulumu dogrulanamadi.' }
} else {
    Write-Host '[OK] FFmpeg hazir.' -ForegroundColor Green
}

# 3. Node paketleri
Install-NpmDir -DirPath (Join-Path $Root 'trhub') -Label 'trhub'
Install-NpmDir -DirPath (Join-Path $Root 'mega-bridge') -Label 'mega-bridge'

# 4. cs-host runtime bagimliliklari (cs-host-deps.zip)
$csAppJar = Join-Path $Root 'cs-host\lib\cs-app.jar'
$androidJar = Join-Path $Root 'cs-host\lib\android.jar'
$dexBat = Join-Path $Root 'cs-host\tools\dex-tools-v2.4\d2j-dex2jar.bat'
$depsReady = (Test-Path -LiteralPath $csAppJar) -and (Test-Path -LiteralPath $androidJar) -and (Test-Path -LiteralPath $dexBat)

if ((-not $depsReady) -or (-not [string]::IsNullOrWhiteSpace($DepsZip))) {
    $zipSource = ''
    $tempDownload = $false

    if (-not [string]::IsNullOrWhiteSpace($DepsZip)) {
        if (-not (Test-Path -LiteralPath $DepsZip)) {
            throw ('Belirtilen DepsZip dosyasi bulunamadi: ' + $DepsZip)
        }
        $zipSource = (Resolve-Path -LiteralPath $DepsZip).Path
    } else {
        $localCandidates = @(
            (Join-Path $Root 'cs-host-deps.zip'),
            (Join-Path (Split-Path -Parent $Root) 'lanettirr-release\cs-host-deps.zip')
        )
        foreach ($c in $localCandidates) {
            if (Test-Path -LiteralPath $c) {
                $zipSource = $c
                break
            }
        }
        if (-not $zipSource) {
            $zipSource = Join-Path $env:TEMP ('lanettirr-cs-host-deps-' + [Guid]::NewGuid().ToString('N') + '.zip')
            $shaSource = Join-Path $env:TEMP ('lanettirr-cs-host-deps-' + [Guid]::NewGuid().ToString('N') + '.sha256')
            $tempDownload = $true
            $fallbackDepsUrl = 'https://github.com/0mamiis/lanettirr/releases/download/v2.1.6/cs-host-deps.zip'
            $urlsToTry = @($DepsUrl)
            if ($DepsUrl -ne $fallbackDepsUrl) { $urlsToTry += $fallbackDepsUrl }
            $downloaded = $false
            $lastErr = ''
            $curl = Get-Command curl.exe -ErrorAction SilentlyContinue
            $downloadFile = {
                param([string]$Url, [string]$OutFile)
                Remove-Item -LiteralPath $OutFile -Force -ErrorAction SilentlyContinue
                if ($curl) {
                    $prevEap = $ErrorActionPreference
                    $ErrorActionPreference = 'Continue'
                    try {
                        & $curl.Source -fsSL --retry 3 --retry-delay 2 -o $OutFile $Url
                        $cCode = $LASTEXITCODE
                    } finally {
                        $ErrorActionPreference = $prevEap
                    }
                    return ($cCode -eq 0 -and (Test-Path -LiteralPath $OutFile))
                } else {
                    try {
                        Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $OutFile
                        return (Test-Path -LiteralPath $OutFile)
                    } catch {
                        return $false
                    }
                }
            }
            $verifiedDownload = $false
            foreach ($tryUrl in $urlsToTry) {
                Write-Host ('[indir] cs-host-deps.zip indiriliyor: ' + $tryUrl) -ForegroundColor Cyan
                if (-not (& $downloadFile $tryUrl $zipSource)) {
                    $lastErr = 'indirme basarisiz: ' + $tryUrl
                    continue
                }
                if ($SkipHashCheck) {
                    $downloaded = $true
                    $verifiedDownload = $true
                    break
                }
                $expectedForUrl = ''
                if ($tryUrl -eq $fallbackDepsUrl) {
                    $expectedForUrl = $ExpectedSha256
                } else {
                    $tryShaUrl = $tryUrl -replace '\.zip$', '.sha256'
                    if ((& $downloadFile $tryShaUrl $shaSource)) {
                        $shaRaw = (Get-Content -LiteralPath $shaSource -Raw -ErrorAction SilentlyContinue).Trim()
                        if ($shaRaw -match '^([A-Fa-f0-9]{64})') {
                            $expectedForUrl = $Matches[1].ToUpperInvariant()
                        }
                    }
                    Remove-Item -LiteralPath $shaSource -Force -ErrorAction SilentlyContinue
                }
                if (-not $expectedForUrl) {
                    $lastErr = 'SHA-256 dosyasi indirilemedi: ' + $tryUrl
                    Write-Warning ('[UYARI] ' + $lastErr + '; yedek surume geciliyor...')
                    Remove-Item -LiteralPath $zipSource -Force -ErrorAction SilentlyContinue
                    continue
                }
                Write-Host '[dogrula] cs-host-deps.zip SHA-256 kontrol ediliyor...' -ForegroundColor Cyan
                $actualHash = (Get-FileHash -LiteralPath $zipSource -Algorithm SHA256).Hash.ToUpperInvariant()
                if ($actualHash -ne $expectedForUrl) {
                    $lastErr = 'SHA-256 uyusmadi (' + $tryUrl + ')! Beklenen: ' + $expectedForUrl + ' | Bulunan: ' + $actualHash
                    Write-Warning ('[UYARI] ' + $lastErr)
                    Remove-Item -LiteralPath $zipSource -Force -ErrorAction SilentlyContinue
                    continue
                }
                Write-Host '[OK] SHA-256 dogrulandi.' -ForegroundColor Green
                $downloaded = $true
                $verifiedDownload = $true
                break
            }
            if (-not $downloaded) {
                Remove-Item -LiteralPath $zipSource -Force -ErrorAction SilentlyContinue
                Remove-Item -LiteralPath $shaSource -Force -ErrorAction SilentlyContinue
                throw ('cs-host-deps.zip indirilemedi (' + $lastErr + ').')
            }
        }
    }

    try {
        if ((-not $SkipHashCheck) -and (-not $verifiedDownload)) {
            Write-Host '[dogrula] cs-host-deps.zip SHA-256 kontrol ediliyor...' -ForegroundColor Cyan
            $actualHash = (Get-FileHash -LiteralPath $zipSource -Algorithm SHA256).Hash.ToUpperInvariant()
            if ($actualHash -ne $ExpectedSha256) {
                throw ('SHA-256 uyusmadi! Beklenen: ' + $ExpectedSha256 + ' | Bulunan: ' + $actualHash)
            }
            Write-Host '[OK] SHA-256 dogrulandi.' -ForegroundColor Green
        }

        Write-Host '[ac] cs-host-deps.zip cikartiliyor...' -ForegroundColor Cyan
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $rootFull = [System.IO.Path]::GetFullPath($Root).TrimEnd('\') + '\'
        $zipArch = [System.IO.Compression.ZipFile]::OpenRead($zipSource)
        try {
            foreach ($ze in $zipArch.Entries) {
                $rawName = $ze.FullName
                if ($rawName -match '(^|[\\/])\.\.([\\/]|$)' -or $rawName.StartsWith('/') -or $rawName.StartsWith('\') -or $rawName -match '^[A-Za-z]:') {
                    throw ('Guvensiz arsiv girisi engellendi: ' + $rawName)
                }
                $targetPath = [System.IO.Path]::GetFullPath((Join-Path $Root $rawName))
                if (-not $targetPath.StartsWith($rootFull, [System.StringComparison]::OrdinalIgnoreCase)) {
                    throw ('Zip-Slip engellendi: ' + $rawName)
                }
                if ($rawName.EndsWith('/') -or $rawName.EndsWith('\')) {
                    New-Item -ItemType Directory -Path $targetPath -Force | Out-Null
                } else {
                    $parent = Split-Path -Parent $targetPath
                    if ($parent) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
                    [System.IO.Compression.ZipFileExtensions]::ExtractToFile($ze, $targetPath, $true)
                }
            }
        } finally {
            $zipArch.Dispose()
        }
        try {
            Get-ChildItem -Path (Join-Path $Root 'cs-host') -Recurse -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue
        } catch {
        }
    } finally {
        if ($tempDownload -and (Test-Path -LiteralPath $zipSource)) {
            Remove-Item -LiteralPath $zipSource -Force -ErrorAction SilentlyContinue
        }
    }
} else {
    Write-Host '[OK] cs-host bagimliliklari zaten kurulu.' -ForegroundColor Green
}

# 5. Dosya butunluk kontrolu
foreach ($req in @($csAppJar, $androidJar, $dexBat)) {
    if (-not (Test-Path -LiteralPath $req)) {
        throw ('Eksik runtime dosyasi: ' + $req)
    }
}

# 6. Windows otomatik baslatma (varsayilan acik; -NoAutoStart veya 'h'/'n' ile kapatilabilir)
$enableAutoStart = $true
if ($NoAutoStart) {
    $enableAutoStart = $false
} elseif (-not $AutoStart -and -not $NoPrompt) {
    $ans = Read-Host 'Windows acilisinda otomatik baslatilsin mi? (E/h)'
    if (-not [string]::IsNullOrWhiteSpace($ans)) {
        $ansUpper = $ans.Trim().ToUpperInvariant()
        if ($ansUpper.StartsWith('H') -or $ansUpper.StartsWith('N')) {
            $enableAutoStart = $false
        }
    }
}

$runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$legacyLnkPath = Join-Path (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup') 'Lanettirr-Nuvio.lnk'
if ($enableAutoStart) {
    $vbsPath = Join-Path $Root 'scripts\start-hidden.vbs'
    if (-not (Test-Path -LiteralPath $runKey)) {
        New-Item -Path $runKey -Force | Out-Null
    }
    $runValue = 'wscript.exe "' + $vbsPath + '"'
    Set-ItemProperty -Path $runKey -Name 'Lanettirr' -Value $runValue
    if (Test-Path -LiteralPath $legacyLnkPath) {
        Remove-Item -LiteralPath $legacyLnkPath -Force -ErrorAction SilentlyContinue
    }
    Write-Host ('[OK] Otomatik baslatma kaydedildi (HKCU Run\Lanettirr): ' + $runValue) -ForegroundColor Green
} else {
    try {
        if (Test-Path -LiteralPath $runKey) {
            Remove-ItemProperty -Path $runKey -Name 'Lanettirr' -ErrorAction SilentlyContinue
        }
    } catch {
    }
    if (Test-Path -LiteralPath $legacyLnkPath) {
        Remove-Item -LiteralPath $legacyLnkPath -Force -ErrorAction SilentlyContinue
    }
    $cfgDir = Join-Path $Root 'mega-bridge'
    $cfgPath = Join-Path $cfgDir 'saved-config.json'
    try {
        if (-not (Test-Path -LiteralPath $cfgDir)) {
            New-Item -ItemType Directory -Path $cfgDir -Force | Out-Null
        }
        $cfg = [ordered]@{}
        if (Test-Path -LiteralPath $cfgPath) {
            try {
                $rawCfg = [System.IO.File]::ReadAllText($cfgPath, [System.Text.Encoding]::UTF8)
                if (-not [string]::IsNullOrWhiteSpace($rawCfg)) {
                    $parsed = $rawCfg | ConvertFrom-Json
                    if ($null -ne $parsed) {
                        foreach ($prop in $parsed.PSObject.Properties) {
                            $cfg[$prop.Name] = $prop.Value
                        }
                    }
                }
            } catch {
                $cfg = [ordered]@{}
            }
        }
        $cfg['autoStart'] = $false
        $cfg['autoStartUpdatedAt'] = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
        $jsonOut = ($cfg | ConvertTo-Json -Depth 20) + "`n"
        $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
        [System.IO.File]::WriteAllText($cfgPath, $jsonOut, $utf8NoBom)
        Write-Host '[INFO] Otomatik baslatma kapali olarak kaydedildi (mega-bridge\saved-config.json).' -ForegroundColor Yellow
    } catch {
        Write-Host ('[WARN] saved-config.json guncellenemedi: ' + $_.Exception.Message) -ForegroundColor Yellow
    }
}

Write-Host ''
Write-Host '=== Kurulum Tamamlandi! ===' -ForegroundColor Green
Write-Host 'Now run start.bat and open the config panel in your browser:'
Write-Host '  Ayar Paneli    : http://127.0.0.1:17410/configure'
Write-Host '  Nuvio Repo     : http://127.0.0.1:17410/saved/nuvio-repo/manifest.json'
Write-Host '  CloudStream 3  : http://127.0.0.1:17410/saved/cs3/repo.json'
Write-Host '  Fusion Rozet   : http://127.0.0.1:17410/badges.json'
Write-Host '  Stremio        : http://127.0.0.1:17410/saved/manifest.json'
Write-Host 'Not: Nuvio eklenti ayarlarinda "Eklenti saglayicilarini depoya gore grupla" secenegini acin.'

