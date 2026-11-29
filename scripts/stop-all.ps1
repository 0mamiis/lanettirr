param(
    [int[]]$ExcludePid = @()
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$PidFile = Join-Path $Root '.runtime\pids.json'
$SpecFile = Join-Path $Root '.runtime\watchdog-specs.json'

Remove-Item -LiteralPath $SpecFile -Force -ErrorAction SilentlyContinue

if (-not (Test-Path -LiteralPath $PidFile)) {
    Write-Host 'Calisan kayitli Lanettirr servisi bulunamadi (.runtime\pids.json yok).' -ForegroundColor Yellow
    exit 0
}

try {
    $data = Get-Content -LiteralPath $PidFile -Raw | ConvertFrom-Json
} catch {
    Remove-Item -LiteralPath $PidFile -Force -ErrorAction SilentlyContinue
    Write-Warning 'pids.json okunamadi ve temizlendi.'
    exit 0
}

$procRows = @()
try { $procRows = @(Get-CimInstance Win32_Process -ErrorAction Stop | Select-Object ProcessId, ParentProcessId) } catch {
    try { $procRows = @(Get-WmiObject Win32_Process -ErrorAction SilentlyContinue | Select-Object ProcessId, ParentProcessId) } catch { $procRows = @() }
}
$parentOf = @{}
$childrenOf = @{}
foreach ($row in $procRows) {
    $rowPid = [int]$row.ProcessId
    $rowPpid = [int]$row.ParentProcessId
    $parentOf[$rowPid] = $rowPpid
    if (-not $childrenOf.ContainsKey($rowPpid)) { $childrenOf[$rowPpid] = New-Object System.Collections.Generic.List[int] }
    $childrenOf[$rowPpid].Add($rowPid)
}
$protected = New-Object 'System.Collections.Generic.HashSet[int]'
$seedPids = @($PID) + @($ExcludePid | Where-Object { $_ -gt 0 })
foreach ($seed in $seedPids) {
    $cur = [int]$seed
    $hops = 0
    while ($cur -gt 0 -and $hops -lt 32) {
        [void]$protected.Add($cur)
        if (-not $parentOf.ContainsKey($cur)) { break }
        $nxt = [int]$parentOf[$cur]
        if ($nxt -eq $cur -or $nxt -le 0) { break }
        $cur = $nxt
        $hops++
    }
}
function Get-SubtreePids {
    param([int]$RootPid)
    $out = New-Object System.Collections.Generic.List[int]
    $seen = New-Object 'System.Collections.Generic.HashSet[int]'
    $q = New-Object System.Collections.Generic.Queue[int]
    $q.Enqueue($RootPid)
    [void]$seen.Add($RootPid)
    while ($q.Count -gt 0) {
        $x = $q.Dequeue()
        $out.Add($x)
        if ($childrenOf.ContainsKey($x)) {
            foreach ($ch in $childrenOf[$x]) {
                if ($seen.Add($ch)) { $q.Enqueue($ch) }
            }
        }
    }
    return $out
}

$stopped = 0
if ($data -and $data.processes) {
    $ordered = @($data.processes | Where-Object { $_.name -eq 'watchdog' }) + @($data.processes | Where-Object { $_.name -ne 'watchdog' })
    foreach ($item in $ordered) {
        if (-not $item.pid) { continue }
        $procId = [int]$item.pid
        if ($protected.Contains($procId)) {
            $existsSelf = Get-Process -Id $procId -ErrorAction SilentlyContinue
            if ($existsSelf -and ($procId -ne $PID) -and (-not ($ExcludePid -contains $procId))) {
                $sub = Get-SubtreePids -RootPid $procId
                for ($si = $sub.Count - 1; $si -ge 0; $si--) {
                    $cand = $sub[$si]
                    if ($protected.Contains($cand)) { continue }
                    try { & taskkill.exe /PID $cand /F 2>$null | Out-Null } catch {}
                }
                try { & taskkill.exe /PID $procId /F 2>$null | Out-Null } catch {}
                Write-Host ('[DURDUR] ' + $item.name + ' (PID ' + $procId + ', guncelleyici korundu)') -ForegroundColor Cyan
                $stopped++
            }
            continue
        }
        $exists = Get-Process -Id $procId -ErrorAction SilentlyContinue
        if ($exists) {
            $sub = Get-SubtreePids -RootPid $procId
            $hasProtectedDesc = $false
            foreach ($cand in $sub) { if ($protected.Contains($cand)) { $hasProtectedDesc = $true; break } }
            if ($hasProtectedDesc) {
                for ($si = $sub.Count - 1; $si -ge 0; $si--) {
                    $cand = $sub[$si]
                    if ($protected.Contains($cand)) { continue }
                    try { & taskkill.exe /PID $cand /F 2>$null | Out-Null } catch {}
                }
            } else {
                & taskkill.exe /PID $procId /T /F 2>$null | Out-Null
            }
            Write-Host ('[DURDUR] ' + $item.name + ' (PID ' + $procId + ')') -ForegroundColor Cyan
            $stopped++
        }
    }
}

Remove-Item -LiteralPath $PidFile -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $SpecFile -Force -ErrorAction SilentlyContinue
Write-Host ('Toplam ' + $stopped + ' servis durduruldu.') -ForegroundColor Green

