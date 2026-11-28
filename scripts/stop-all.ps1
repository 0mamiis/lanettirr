$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$PidFile = Join-Path $Root '.runtime\pids.json'
$SpecFile = Join-Path $Root '.runtime\watchdog-specs.json'

Remove-Item -LiteralPath $SpecFile -Force -ErrorAction SilentlyContinue

$stopped = 0
if (Test-Path -LiteralPath $PidFile) {
    $data = $null
    try {
        $data = Get-Content -LiteralPath $PidFile -Raw | ConvertFrom-Json
    } catch {
        Remove-Item -LiteralPath $PidFile -Force -ErrorAction SilentlyContinue
        Write-Warning 'pids.json okunamadi ve temizlendi.'
    }

    if ($data -and $data.processes) {
        $ordered = @($data.processes | Where-Object { $_.name -eq 'watchdog' }) + @($data.processes | Where-Object { $_.name -ne 'watchdog' })
        foreach ($item in $ordered) {
            if (-not $item.pid) { continue }
            $procId = [int]$item.pid
            $exists = Get-Process -Id $procId -ErrorAction SilentlyContinue
            if ($exists) {
                try { cmd /c "taskkill /PID $procId /T /F >nul 2>&1" } catch {}
                Write-Host ('[DURDUR] ' + $item.name + ' (PID ' + $procId + ')') -ForegroundColor Cyan
                $stopped++
            }
        }
    }
}

Remove-Item -LiteralPath $PidFile -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $SpecFile -Force -ErrorAction SilentlyContinue

# Fallback sweep: terminate only lingering Lanettirr service/watchdog processes (never callers)
$normRoot = [regex]::Escape($Root.TrimEnd('\'))
$parentPid = 0
try {
    $selfProc = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $PID) -ErrorAction SilentlyContinue
    if ($selfProc) { $parentPid = [int]$selfProc.ParentProcessId }
} catch {}
try {
    $orphans = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
        $_.ProcessId -ne $PID -and
        $_.ProcessId -ne $parentPid -and
        $_.Name -match '^(node|java|powershell)\.exe$' -and
        $_.CommandLine -and
        $_.CommandLine -match $normRoot -and
        $_.CommandLine -match '(watchdog-all\.ps1|mega-bridge|trhub|kraptor-bridge|egress|cs-host)' -and
        $_.CommandLine -notmatch 'stop-all\.ps1'
    }
    foreach ($op in $orphans) {
        try {
            & taskkill.exe /PID ([int]$op.ProcessId) /T /F 2>$null | Out-Null
            $stopped++
        } catch {}
    }
} catch {}

Write-Host ('Toplam ' + $stopped + ' servis durduruldu.') -ForegroundColor Green

