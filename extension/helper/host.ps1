# Помощник обновлений «Автореклама для форумов».
# Chrome запускает его по запросу расширения (Native Messaging): скачивает новую версию с GitHub
# и заменяет файлы в папке расширения. Принимает архивы только из репозитория itaikokoro-web/forum-autoad.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$Repo = 'https://github.com/itaikokoro-web/forum-autoad/releases/download/'
$ExtDir = Split-Path -Parent $PSScriptRoot

function Read-Msg {
  $in = [Console]::OpenStandardInput()
  $lenBuf = New-Object byte[] 4
  $n = 0
  while ($n -lt 4) { $r = $in.Read($lenBuf, $n, 4 - $n); if ($r -le 0) { return $null }; $n += $r }
  $len = [BitConverter]::ToInt32($lenBuf, 0)
  $buf = New-Object byte[] $len
  $n = 0
  while ($n -lt $len) { $r = $in.Read($buf, $n, $len - $n); if ($r -le 0) { break }; $n += $r }
  return ([Text.Encoding]::UTF8.GetString($buf, 0, $n) | ConvertFrom-Json)
}
function Send-Msg($obj) {
  $json = $obj | ConvertTo-Json -Compress -Depth 5
  $bytes = [Text.Encoding]::UTF8.GetBytes($json)
  $out = [Console]::OpenStandardOutput()
  $out.Write([BitConverter]::GetBytes([int32]$bytes.Length), 0, 4)
  $out.Write($bytes, 0, $bytes.Length)
  $out.Flush()
}

try {
  $m = Read-Msg
  if (-not $m) { exit 0 }
  if ($m.cmd -eq 'ping') { Send-Msg @{ ok = $true; helper = 1; dir = $ExtDir }; exit 0 }
  if ($m.cmd -eq 'update') {
    $url = [string]$m.url
    $ver = [string]$m.version
    if (-not $url.StartsWith($Repo)) { throw "адрес не из репозитория forum-autoad: $url" }
    if ($ver -notmatch '^\d+(\.\d+){1,3}$') { throw "неверный номер версии: $ver" }
    $tmp = Join-Path $env:TEMP ('forum_autoad_upd_' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $tmp | Out-Null
    try {
      $zip = Join-Path $tmp 'upd.zip'
      Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing
      $x = Join-Path $tmp 'x'
      Expand-Archive -Path $zip -DestinationPath $x -Force
      $mf = Get-ChildItem -Path $x -Recurse -Filter 'manifest.json' | Sort-Object { $_.FullName.Length } | Select-Object -First 1
      if (-not $mf) { throw 'в архиве нет manifest.json' }
      $src = $mf.DirectoryName.TrimEnd('\')
      $mv = (Get-Content -Raw -Encoding UTF8 $mf.FullName | ConvertFrom-Json).version
      if ($mv -ne $ver) { throw "в архиве версия $mv, а ожидалась $ver" }
      $cut = $src.Length + 1
      Get-ChildItem -Path $src -Recurse -File -Force | ForEach-Object {
        $rel = $_.FullName.Substring($cut)
        if ($rel -ieq 'helper\host.bat') { return }   # этот файл сейчас выполняется
        $dst = Join-Path $ExtDir $rel
        $dd = Split-Path -Parent $dst
        if (-not (Test-Path -LiteralPath $dd)) { New-Item -ItemType Directory -Path $dd -Force | Out-Null }
        Copy-Item -LiteralPath $_.FullName -Destination $dst -Force
      }
    } finally { Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue }
    Send-Msg @{ ok = $true; version = $ver }
    exit 0
  }
  Send-Msg @{ ok = $false; error = 'неизвестная команда' }
} catch {
  Send-Msg @{ ok = $false; error = $_.Exception.Message }
}
