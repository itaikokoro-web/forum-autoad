# Установка помощника обновлений «Автореклама для форумов» (один раз).
$ErrorActionPreference = 'Stop'
$Name = 'com.forum_autoad.updater'
$ExtDir = (Resolve-Path (Split-Path -Parent $PSScriptRoot)).Path.TrimEnd('\')
$HostBat = Join-Path $PSScriptRoot 'host.bat'
Write-Host ''
Write-Host 'Установка помощника обновлений для «Автореклама для форумов»'
Write-Host "Папка расширения: $ExtDir"

# ID расширения ищем в настройках браузеров по пути к этой папке
$ids = New-Object 'System.Collections.Generic.HashSet[string]'
$roots = @("$env:LOCALAPPDATA\Google\Chrome\User Data", "$env:LOCALAPPDATA\Microsoft\Edge\User Data")
foreach ($root in $roots) {
  if (-not (Test-Path -LiteralPath $root)) { continue }
  foreach ($prof in Get-ChildItem -LiteralPath $root -Directory) {
    foreach ($f in @('Secure Preferences', 'Preferences')) {
      $p = Join-Path $prof.FullName $f
      if (-not (Test-Path -LiteralPath $p)) { continue }
      try { $j = Get-Content -Raw -Encoding UTF8 -LiteralPath $p | ConvertFrom-Json } catch { continue }
      $set = $j.extensions.settings
      if (-not $set) { continue }
      foreach ($prop in $set.PSObject.Properties) {
        $path = [string]$prop.Value.path
        if ($path -and ($path.TrimEnd('\') -ieq $ExtDir)) { [void]$ids.Add($prop.Name) }
      }
    }
  }
}
if ($ids.Count -eq 0) {
  Write-Host 'Не нашла расширение в настройках браузера автоматически.'
  $id = (Read-Host 'Вставьте ID расширения (он есть в расширении: «Ещё» → «Обновления»)').Trim()
  if ($id -notmatch '^[a-p]{32}$') { Write-Host 'Это не похоже на ID расширения. Установка прервана.'; exit 1 }
  [void]$ids.Add($id)
}

$origins = @()
foreach ($i in $ids) { $origins += "chrome-extension://$i/" }
$manifest = [ordered]@{
  name = $Name
  description = 'Обновление расширения «Автореклама для форумов»'
  path = $HostBat
  type = 'stdio'
  allowed_origins = $origins
}
$dir = Join-Path $env:LOCALAPPDATA 'forum_autoad'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$mpath = Join-Path $dir "$Name.json"
[IO.File]::WriteAllText($mpath, ($manifest | ConvertTo-Json -Depth 4), (New-Object Text.UTF8Encoding($false)))
foreach ($k in @('HKCU:\Software\Google\Chrome\NativeMessagingHosts', 'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts')) {
  $key = "$k\$Name"
  New-Item -Path $key -Force | Out-Null
  Set-ItemProperty -Path $key -Name '(default)' -Value $mpath
}
Write-Host ''
Write-Host ('Готово. Помощник установлен для расширения: ' + ($ids -join ', '))
Write-Host 'Вернитесь в расширение: «Ещё» → «Обновления» → «Проверить обновления».'
Write-Host 'Если перенесёте папку расширения в другое место, запустите install.bat ещё раз.'
