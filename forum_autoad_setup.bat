<# : batch
@echo off
chcp 65001 >nul
title Forum autoad setup
powershell -NoLogo -NoProfile -ExecutionPolicy Bypass -Command "$f='%~f0'; iex ((Get-Content -LiteralPath $f -Encoding UTF8 -Raw) -replace '^\uFEFF','')"
echo.
pause
exit /b
#>
# Установка и обновление «Автореклама для форумов» (Windows). Этот файл можно запускать повторно: он обновит расширение.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$Zip = 'https://github.com/itaikokoro-web/forum-autoad/releases/latest/download/forum_autoad_ext.zip'
function Say($t, $c = 'Gray') { Write-Host $t -ForegroundColor $c }

Say ''
Say '  Автореклама для форумов — установка' 'Cyan'
Say '  ------------------------------------' 'Cyan'

# 1. Куда ставить: если расширение уже стоит (например, на рабочем столе), обновляем ту же папку
$candidates = @(
  (Join-Path ([Environment]::GetFolderPath('Desktop')) 'forum_autoad_ext'),
  (Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'forum_autoad_ext')
)
$Dir = $candidates | Where-Object { Test-Path (Join-Path $_ 'manifest.json') } | Select-Object -First 1
$isUpdate = [bool]$Dir
if (-not $Dir) { $Dir = $candidates[1] }
Say ''
Say ("  Папка расширения: " + $Dir)

# 2. Скачиваем последнюю версию с GitHub и раскладываем файлы (настройки хранятся в Chrome и не пропадают)
$tmp = Join-Path $env:TEMP ('forum_autoad_setup_' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tmp | Out-Null
try {
  Say '  Скачиваю последнюю версию…'
  $z = Join-Path $tmp 'ext.zip'
  Invoke-WebRequest -Uri $Zip -OutFile $z -UseBasicParsing
  Expand-Archive -Path $z -DestinationPath (Join-Path $tmp 'x') -Force
  $mf = Get-ChildItem -Path (Join-Path $tmp 'x') -Recurse -Filter 'manifest.json' | Sort-Object { $_.FullName.Length } | Select-Object -First 1
  if (-not $mf) { throw 'в архиве нет manifest.json' }
  $src = $mf.DirectoryName.TrimEnd('\'); $cut = $src.Length + 1
  New-Item -ItemType Directory -Force -Path $Dir | Out-Null
  Get-ChildItem -Path $src -Recurse -File -Force | ForEach-Object {
    $dst = Join-Path $Dir $_.FullName.Substring($cut)
    $dd = Split-Path -Parent $dst
    if (-not (Test-Path -LiteralPath $dd)) { New-Item -ItemType Directory -Path $dd -Force | Out-Null }
    Copy-Item -LiteralPath $_.FullName -Destination $dst -Force
  }
  $ver = (Get-Content -Raw -Encoding UTF8 (Join-Path $Dir 'manifest.json') | ConvertFrom-Json).version
  Say ("  Готово: версия " + $ver) 'Green'
} finally { Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue }

# 3. Подключаем расширение в Chrome (этот шаг Chrome разрешает сделать только вручную)
$loaded = $false
foreach ($root in @("$env:LOCALAPPDATA\Google\Chrome\User Data")) {
  if (-not (Test-Path -LiteralPath $root)) { continue }
  foreach ($prof in Get-ChildItem -LiteralPath $root -Directory) {
    $p = Join-Path $prof.FullName 'Secure Preferences'
    if ((Test-Path -LiteralPath $p) -and ((Get-Content -Raw -Encoding UTF8 -LiteralPath $p) -match [regex]::Escape(($Dir -replace '\\', '\\')))) { $loaded = $true }
  }
}
if ($isUpdate -and $loaded) {
  Say ''
  Say '  Расширение уже подключено. Откройте chrome://extensions и нажмите круглую стрелку «Обновить» у расширения' 'Yellow'
  Say '  (или в самом расширении: «Ещё» → «Обновления»).' 'Yellow'
} else {
  try { Set-Clipboard -Value $Dir } catch {}
  try { Start-Process 'chrome.exe' 'chrome://extensions/' } catch { Say '  Не получилось открыть Chrome сам — откройте в нём адрес chrome://extensions' 'Yellow' }
  Say ''
  Say '  Сейчас откроется Chrome на странице расширений. Сделайте три шага:' 'Yellow'
  Say '   1) справа вверху включите «Режим разработчика»;'
  Say '   2) нажмите «Загрузить распакованное расширение»;'
  Say ("   3) выберите папку  " + $Dir)
  Say '      (путь уже скопирован: в окне выбора папки вставьте его Ctrl+V в строку адреса и нажмите «Выбор папки»).'
  Say ''
  Read-Host '  Когда «Автореклама для форумов» появится в списке расширений, нажмите Enter' | Out-Null
}

# 4. Помощник обновлений: дальше новые версии будут ставиться сами
Say ''
Say '  Подключаю автообновление…'
& (Join-Path $Dir 'helper\install.ps1')

Say ''
Say '  Всё готово. Значок расширения появится на панели Chrome (кнопка-пазл → закрепить).' 'Green'
Say '  Инструкция: https://github.com/itaikokoro-web/forum-autoad#readme'
