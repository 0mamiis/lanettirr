@echo off
setlocal
set "LANETTIRR_PORT=17410"
if exist "%~dp0.env" (
  for /f "usebackq delims=" %%P in (`"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -Command "$p=17410;$fb=0;foreach($r in (Get-Content -LiteralPath '%~dp0.env' -Encoding UTF8)){$l=$r.Trim();if(-not $l -or $l.StartsWith('#')){continue};$i=$l.IndexOf('=');if($i -le 0){continue};$k=$l.Substring(0,$i).Trim();$v=$l.Substring($i+1).Trim();if(($v.Length -ge 2) -and (($v.StartsWith([char]34) -and $v.EndsWith([char]34)) -or ($v.StartsWith([char]39) -and $v.EndsWith([char]39)))){$v=$v.Substring(1,$v.Length-2)}else{$v=($v -replace '\s+#.*$','').Trim()};if($v -match '^\d{1,5}$'){$n=[int]$v;if($n -ge 1 -and $n -le 65535){if($k -ieq 'MEGA_PORT'){$p=$n}elseif($k -ieq 'PORT'){$fb=$n}}}};if($p -eq 17410 -and $fb -gt 0){$p=$fb};Write-Output $p"`) do set "LANETTIRR_PORT=%%P"
)
start "" "http://127.0.0.1:%LANETTIRR_PORT%/configure"
