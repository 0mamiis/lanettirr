param(
    [string]$CsAppJar = "",
    [string]$AndroidJar = "",
    [string]$KotlinStdlibJar = "",
    [string]$D8Bat = ""
)
$ErrorActionPreference = "Stop"
$PluginRoot = $PSScriptRoot
$RepoRoot = Split-Path -Parent $PluginRoot
$OutClasses = Join-Path $PluginRoot "build/classes"
$OutDexDir = Join-Path $RepoRoot "mega-bridge/cs3"

$SdkRoot = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } elseif ($env:ANDROID_SDK_ROOT) { $env:ANDROID_SDK_ROOT } else { "" }

if (-not $CsAppJar) {
    $candCs = Join-Path $RepoRoot "cs-host/lib/cs-app.jar"
    $fallbackCs = Join-Path $RepoRoot "android-app/app/libs/cs-runtime.jar"
    if (Test-Path -LiteralPath $candCs) { $CsAppJar = $candCs }
    elseif (Test-Path -LiteralPath $fallbackCs) { $CsAppJar = $fallbackCs }
    else { $CsAppJar = $candCs }
}
if (-not $AndroidJar) {
    $candAnd = Join-Path $RepoRoot "cs-host/lib/android.jar"
    if (Test-Path -LiteralPath $candAnd) {
        $AndroidJar = $candAnd
    } elseif ($SdkRoot -and (Test-Path -LiteralPath (Join-Path $SdkRoot "platforms"))) {
        $plat = Get-ChildItem -Path (Join-Path $SdkRoot "platforms") -Directory -Filter "android-*" -ErrorAction SilentlyContinue |
            Sort-Object Name -Descending |
            ForEach-Object { Join-Path $_.FullName "android.jar" } |
            Where-Object { Test-Path -LiteralPath $_ } |
            Select-Object -First 1
        $AndroidJar = if ($plat) { $plat } else { $candAnd }
    } else {
        $AndroidJar = $candAnd
    }
}
if (-not $KotlinStdlibJar) { $KotlinStdlibJar = Join-Path $RepoRoot "cs-host/lib/kotlin-stdlib.jar" }
if (-not $D8Bat) {
    $cand = Get-Command d8.bat -ErrorAction SilentlyContinue
    if ($cand) { $D8Bat = $cand.Source }
    elseif ($SdkRoot -and (Test-Path -LiteralPath (Join-Path $SdkRoot "build-tools"))) {
        $bt = Get-ChildItem -Path (Join-Path $SdkRoot "build-tools") -Directory -ErrorAction SilentlyContinue |
            Sort-Object Name -Descending |
            ForEach-Object { Join-Path $_.FullName "d8.bat" } |
            Where-Object { Test-Path -LiteralPath $_ } |
            Select-Object -First 1
        if ($bt) { $D8Bat = $bt }
    }
}
foreach ($req in @($CsAppJar, $AndroidJar, $D8Bat)) {
    if (-not $req -or -not (Test-Path -LiteralPath $req)) { throw ("Missing build dependency: " + $req) }
}
if (Test-Path -LiteralPath $OutClasses) { Remove-Item -LiteralPath $OutClasses -Recurse -Force }
New-Item -ItemType Directory -Path $OutClasses -Force | Out-Null
New-Item -ItemType Directory -Path $OutDexDir -Force | Out-Null

$cpList = @($CsAppJar, $AndroidJar)
if ($KotlinStdlibJar -and (Test-Path -LiteralPath $KotlinStdlibJar)) { $cpList += $KotlinStdlibJar }
$cp = $cpList -join ";"
$sources = Get-ChildItem -Path (Join-Path $PluginRoot "src") -Filter "*.java" -Recurse | ForEach-Object { $_.FullName }
& javac --release 8 -encoding UTF-8 -cp $cp -d $OutClasses $sources
if ($LASTEXITCODE -ne 0) { throw "javac failed" }

$classFiles = Get-ChildItem -Path $OutClasses -Filter "*.class" -Recurse | ForEach-Object { $_.FullName }
$d8Args = @("--release", "--min-api", "21", "--lib", $AndroidJar, "--classpath", $CsAppJar)
if ($KotlinStdlibJar -and (Test-Path -LiteralPath $KotlinStdlibJar)) {
    $d8Args += @("--classpath", $KotlinStdlibJar)
}
$d8Args += @("--output", $OutDexDir)
$d8Args += $classFiles
& $D8Bat @d8Args
if ($LASTEXITCODE -ne 0) { throw "d8 failed" }
Write-Host ("Built: " + (Join-Path $OutDexDir "classes.dex")) -ForegroundColor Green
