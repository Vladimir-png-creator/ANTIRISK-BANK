param(
  [int]$Port = 0
)
# АНТИРИСК — проверка банковской выписки. PowerShell-версия (без exe).
# Локальный HTTP-сервер на TcpListener (только 127.0.0.1).
# Анализ и разбор выписки выполняются в браузере (pdf.js + js/ba-core.js);
# сервер отдаёт статику, делает OCR сканов (Windows OCR) и печать PDF (Edge/Chrome headless).

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$PublicDir = Join-Path $Root 'public'
$Version = '2.3.11'
$UpdateUrl = 'https://api.github.com/repos/Vladimir-png-creator/ANTIRISK-BANK/releases/latest'

if ($Port -le 0) {
  if ($env:PORT -and ($env:PORT -match '^\d+$')) { $Port = [int]$env:PORT } else { $Port = 8090 }
}
# Базовый порт; фактический может оказаться больше, если базовый занят
# (другим приложением или HTTP.sys) — сервер сам берёт следующий свободный.
$BasePort = $Port

$script:Stop = $false
$script:WinRtReady = $false
$script:OcrEngine = $null

# ---------- WinRT (рендер PDF и OCR) ----------
function Initialize-WinRt {
  if ($script:WinRtReady) { return }
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType = WindowsRuntime]
  $null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
  $null = [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
  $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation.UniversalApiContract, ContentType = WindowsRuntime]
  $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation.UniversalApiContract, ContentType = WindowsRuntime]
  $script:WinRtReady = $true
}

function AwaitOp($op, [Type]$resultType) {
  $asTaskGeneric = $null
  foreach ($m in [System.WindowsRuntimeSystemExtensions].GetMethods()) {
    if ($m.Name -eq 'AsTask' -and $m.GetParameters().Count -eq 1 -and
        $m.GetParameters()[0].ParameterType.IsGenericType -and
        $m.GetParameters()[0].ParameterType.GetGenericTypeDefinition().FullName -eq 'Windows.Foundation.IAsyncOperation`1') {
      $asTaskGeneric = $m; break
    }
  }
  if (-not $asTaskGeneric) { throw 'AsTask generic not found' }
  $t = $asTaskGeneric.MakeGenericMethod($resultType).Invoke($null, @($op))
  $t.Wait(-1) | Out-Null
  $t.Result
}

function AwaitAction($action) {
  $m = $null
  foreach ($x in [System.WindowsRuntimeSystemExtensions].GetMethods()) {
    if ($x.Name -eq 'AsTask' -and $x.GetParameters().Count -eq 1 -and -not $x.GetParameters()[0].ParameterType.IsGenericType) { $m = $x; break }
  }
  if (-not $m) { throw 'AsTask action not found' }
  $t = $m.Invoke($null, @($action))
  $t.Wait(-1) | Out-Null
}

function Get-OcrEngine {
  if ($script:OcrEngine) { return $script:OcrEngine }
  $lang = $null
  foreach ($l in [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages) {
    if ($l.LanguageTag -eq 'ru') { $lang = $l; break }
  }
  if (-not $lang) { $lang = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages[0] }
  $script:OcrEngine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
  if (-not $script:OcrEngine) { throw 'Windows OCR недоступен' }
  return $script:OcrEngine
}

function Invoke-WindowsOcrPdf([byte[]]$pdfBytes) {
  Initialize-WinRt
  $tmp = Join-Path $env:TEMP ('antirisk-ocr-' + [guid]::NewGuid().ToString('N') + '.pdf')
  [System.IO.File]::WriteAllBytes($tmp, $pdfBytes)
  try {
    $file = AwaitOp ([Windows.Storage.StorageFile]::GetFileFromPathAsync($tmp)) ([Windows.Storage.StorageFile])
    $doc = AwaitOp ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($file)) ([Windows.Data.Pdf.PdfDocument])
    if ($doc.PageCount -gt 80) { throw ('Слишком много страниц для OCR: ' + $doc.PageCount) }
    $engine = Get-OcrEngine
    $pages = New-Object System.Collections.ArrayList
    for ($i = 0; $i -lt $doc.PageCount; $i++) {
      $page = $doc.GetPage([uint32]$i)
      $opts = New-Object Windows.Data.Pdf.PdfPageRenderOptions
      $opts.DestinationWidth = [uint32]([math]::Round([double]$page.Size.Width * 2.0))
      $opts.DestinationHeight = [uint32]([math]::Round([double]$page.Size.Height * 2.0))
      $ms = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
      try {
        AwaitAction ($page.RenderToStreamAsync($ms, $opts))
        $ms.Seek(0) | Out-Null
        $decoder = AwaitOp ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($ms)) ([Windows.Graphics.Imaging.BitmapDecoder])
        $sb = AwaitOp ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
        try {
          $rec = AwaitOp ($engine.RecognizeAsync($sb)) ([Windows.Media.Ocr.OcrResult])
          [void]$pages.Add([string]$rec.Text)
        } finally {
          try { $sb.Dispose() } catch {}
        }
      } finally {
        try { $ms.Dispose() } catch {}
      }
    }
    return $pages
  } finally {
    try { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue } catch {}
  }
}

# ---------- HTTP ----------
function Get-Mime([string]$ext) {
  switch ($ext.ToLowerInvariant()) {
    '.html' { return 'text/html; charset=utf-8' }
    '.js'   { return 'text/javascript; charset=utf-8' }
    '.mjs'  { return 'text/javascript; charset=utf-8' }
    '.css'  { return 'text/css; charset=utf-8' }
    '.json' { return 'application/json; charset=utf-8' }
    '.png'  { return 'image/png' }
    '.svg'  { return 'image/svg+xml' }
    default { return 'application/octet-stream' }
  }
}

function Send-Bytes($stream, [int]$code, [string]$contentType, [byte[]]$body, $extra) {
  $reason = 'OK'
  if ($code -eq 400) { $reason = 'Bad Request' }
  elseif ($code -eq 403) { $reason = 'Forbidden' }
  elseif ($code -eq 404) { $reason = 'Not Found' }
  elseif ($code -eq 405) { $reason = 'Method Not Allowed' }
  elseif ($code -eq 413) { $reason = 'Payload Too Large' }
  elseif ($code -eq 422) { $reason = 'Unprocessable Entity' }
  elseif ($code -eq 500) { $reason = 'Internal Server Error' }
  if ($null -eq $body) { $body = New-Object byte[] 0 }
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.Append("HTTP/1.1 $code $reason`r`n")
  [void]$sb.Append("Content-Type: $contentType`r`n")
  [void]$sb.Append("Content-Length: $($body.Length)`r`n")
  [void]$sb.Append("Cache-Control: no-store, no-cache, must-revalidate`r`n")
  [void]$sb.Append("Pragma: no-cache`r`n")
  [void]$sb.Append("Expires: 0`r`n")
  [void]$sb.Append("Connection: close`r`n")
  if ($extra) {
    foreach ($k in $extra.Keys) { [void]$sb.Append("$k`: $($extra[$k])`r`n") }
  }
  [void]$sb.Append("`r`n")
  $head = [System.Text.Encoding]::ASCII.GetBytes($sb.ToString())
  $stream.Write($head, 0, $head.Length)
  if ($body.Length -gt 0) { $stream.Write($body, 0, $body.Length) }
  $stream.Flush()
}

function Send-Json($stream, [int]$code, $obj) {
  $json = ConvertTo-Json -InputObject $obj -Depth 12 -Compress
  Send-Bytes $stream $code 'application/json; charset=utf-8' ([System.Text.Encoding]::UTF8.GetBytes($json)) $null
}

function Send-Html($stream, [int]$code, [string]$html) {
  Send-Bytes $stream $code 'text/html; charset=utf-8' ([System.Text.Encoding]::UTF8.GetBytes($html)) $null
}

function Find-HeaderEnd([byte[]]$a) {
  for ($i = 3; $i -lt $a.Length; $i++) {
    if ($a[$i] -eq 10 -and $a[$i-1] -eq 13 -and $a[$i-2] -eq 10 -and $a[$i-3] -eq 13) { return $i - 3 }
  }
  return -1
}

function Read-HttpRequest($client) {
  $stream = $client.GetStream()
  $stream.ReadTimeout = 2500
  $ms = New-Object System.IO.MemoryStream
  $buf = New-Object byte[] 65536
  $arr = $null
  $headerEnd = -1
  $total = 0
  while ($true) {
    $n = $stream.Read($buf, 0, $buf.Length)
    if ($n -le 0) { return $null }
    $ms.Write($buf, 0, $n)
    $total += $n
    $arr = $ms.ToArray()
    $headerEnd = Find-HeaderEnd $arr
    if ($headerEnd -ge 0) { break }
    if ($total -gt 1048576) { return $null }
  }
  $headBytes = New-Object byte[] $headerEnd
  [Array]::Copy($arr, 0, $headBytes, 0, $headerEnd)
  $headText = [System.Text.Encoding]::ASCII.GetString($headBytes)
  $lines = $headText -split "`r`n"
  if (-not $lines -or $lines.Count -eq 0) { return $null }
  $parts = $lines[0] -split ' '
  if ($parts.Count -lt 2) { return $null }
  $method = $parts[0].ToUpperInvariant()
  $target = $parts[1]
  $pathname = $target
  $query = ''
  $qi = $target.IndexOf('?')
  if ($qi -ge 0) { $pathname = $target.Substring(0, $qi); $query = $target.Substring($qi + 1) }
  $headers = @{}
  for ($i = 1; $i -lt $lines.Count; $i++) {
    $ln = $lines[$i]
    $ci = $ln.IndexOf(':')
    if ($ci -gt 0) {
      $k = $ln.Substring(0, $ci).Trim().ToLowerInvariant()
      $v = $ln.Substring($ci + 1).Trim()
      $headers[$k] = $v
    }
  }
  $contentLength = 0
  if ($headers.ContainsKey('content-length')) { [void][int]::TryParse([string]$headers['content-length'], [ref]$contentLength) }
  if ($contentLength -lt 0) { $contentLength = 0 }
  # Ограничение размера тела запроса: /api/pdf — 32 МБ, остальные — 128 МБ.
  $maxBody = 128MB
  if ($pathname -eq '/api/pdf') { $maxBody = 32MB }
  if ($contentLength -gt $maxBody) {
    return @{ method = $method; path = $pathname; query = $query; headers = $headers; body = (New-Object byte[] 0); stream = $stream; tooLarge = $true }
  }
  $bodyStart = $headerEnd + 4
  $haveBody = $total - $bodyStart
  if ($haveBody -lt 0) { $haveBody = 0 }
  $body = New-Object byte[] $contentLength
  if ($contentLength -gt 0) {
    $copyN = [Math]::Min($haveBody, $contentLength)
    if ($copyN -gt 0) { [Array]::Copy($arr, $bodyStart, $body, 0, $copyN) }
    $got = $copyN
    $stream.ReadTimeout = 120000
    while ($got -lt $contentLength) {
      $n = $stream.Read($body, $got, $contentLength - $got)
      if ($n -le 0) { break }
      $got += $n
    }
  }
  return @{ method = $method; path = $pathname; query = $query; headers = $headers; body = $body; stream = $stream }
}

# ---------- Статика ----------
function Get-StaticPath([string]$pathname) {
  $rel = 'index.html'
  if ($pathname -and $pathname -ne '/') { $rel = $pathname.TrimStart('/') }
  try { $rel = [System.Uri]::UnescapeDataString($rel) } catch {}
  if ($rel -match '\.\.' -or $rel -match ':') { return $null }
  $pubFull = [System.IO.Path]::GetFullPath($PublicDir)
  $full = [System.IO.Path]::GetFullPath((Join-Path $PublicDir ($rel -replace '/', '\')))
  if (-not $full.StartsWith($pubFull, [System.StringComparison]::OrdinalIgnoreCase)) { return $null }
  if (Test-Path -LiteralPath $full -PathType Leaf) { return $full }
  return $null
}

function Handle-Static($stream, [string]$pathname) {
  $full = Get-StaticPath $pathname
  if (-not $full) {
    Send-Bytes $stream 404 'text/plain; charset=utf-8' ([System.Text.Encoding]::ASCII.GetBytes('Not found')) $null
    return
  }
  try { $bytes = [System.IO.File]::ReadAllBytes($full) } catch {
    Send-Bytes $stream 404 'text/plain; charset=utf-8' ([System.Text.Encoding]::ASCII.GetBytes('Not found')) $null
    return
  }
  $ext = [System.IO.Path]::GetExtension($full)
  Send-Bytes $stream 200 (Get-Mime $ext) $bytes $null
}

# ---------- PDF-экспорт (headless Edge/Chrome) ----------
function Find-Browser {
  $cands = New-Object System.Collections.ArrayList
  $pf = $env:ProgramFiles; $pf86 = ${env:ProgramFiles(x86)}; $local = $env:LOCALAPPDATA
  if ($pf) { [void]$cands.Add((Join-Path $pf 'Microsoft\Edge\Application\msedge.exe')) }
  if ($pf86) { [void]$cands.Add((Join-Path $pf86 'Microsoft\Edge\Application\msedge.exe')) }
  if ($pf) { [void]$cands.Add((Join-Path $pf 'Google\Chrome\Application\chrome.exe')) }
  if ($pf86) { [void]$cands.Add((Join-Path $pf86 'Google\Chrome\Application\chrome.exe')) }
  if ($local) { [void]$cands.Add((Join-Path $local 'Google\Chrome\Application\chrome.exe')) }
  foreach ($c in $cands) {
    if ($c -and (Test-Path -LiteralPath $c)) { return $c }
  }
  return $null
}

function Convert-HtmlToPdf([string]$html) {
  $browser = Find-Browser
  if (-not $browser) { return @{ ok = $false; error = 'Не найден Microsoft Edge или Google Chrome — PDF не сформировать' } }
  $tmpDir = Join-Path $env:TEMP ('antirisk-pdf-' + [guid]::NewGuid().ToString('N'))
  [void](New-Item -ItemType Directory -Path $tmpDir -Force)
  $htmlFile = Join-Path $tmpDir 'report.html'
  $pdfFile = Join-Path $tmpDir 'report.pdf'
  $profileDir = Join-Path $tmpDir 'profile'
  try {
    [System.IO.File]::WriteAllText($htmlFile, $html, (New-Object System.Text.UTF8Encoding($false)))
    $uri = 'file:///' + ($htmlFile -replace '\\', '/')
    $argList = @(
      '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      '--no-pdf-header-footer', '--virtual-time-budget=8000',
      ('--user-data-dir=' + $profileDir),
      ('--print-to-pdf=' + $pdfFile),
      $uri
    )
    # Запуск через ProcessStartInfo с ожиданием: оператор & в PowerShell не ждёт
    # GUI-процесс (msedge.exe) и возвращается сразу, до появления PDF.
    $quoted = @()
    foreach ($a in $argList) { if ($a -match '\s') { $quoted += ('"' + $a + '"') } else { $quoted += $a } }
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $browser
    $psi.Arguments = ($quoted -join ' ')
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    try {
      $p = [System.Diagnostics.Process]::Start($psi)
      if ($p) {
        if (-not $p.WaitForExit(90000)) { try { $p.Kill() } catch {} }
        try { $null = $p.StandardOutput.ReadToEnd() } catch {}
        try { $null = $p.StandardError.ReadToEnd() } catch {}
        try { $p.Dispose() } catch {}
      }
    } catch {}
    if (-not (Test-Path -LiteralPath $pdfFile)) { return @{ ok = $false; error = 'PDF не создан (headless-браузер не вернул файл)' } }
    $fi = Get-Item -LiteralPath $pdfFile
    if ($fi.Length -lt 500) { return @{ ok = $false; error = 'PDF подозрительно мал — вероятно, пустой' } }
    $bytes = [System.IO.File]::ReadAllBytes($pdfFile)
    return @{ ok = $true; bytes = $bytes }
  } finally {
    try { Remove-Item -LiteralPath $tmpDir -Recurse -Force -ErrorAction SilentlyContinue } catch {}
  }
}

function Handle-PdfExport($stream, [byte[]]$body, $headers) {
  try {
    $text = [System.Text.Encoding]::UTF8.GetString($body)
    $html = $text
    $ct = ''
    if ($headers.ContainsKey('content-type')) { $ct = [string]$headers['content-type'] }
    if ($ct -match 'application/json') {
      try {
        $obj = $text | ConvertFrom-Json
        if ($obj -and $obj.PSObject.Properties['html']) { $html = [string]$obj.html } else { $html = '' }
      } catch { $html = '' }
    }
    if (-not $html -or $html.Length -lt 100) { Send-Json $stream 400 @{ error = 'Нет HTML для печати' }; return }
    $r = Convert-HtmlToPdf $html
    if (-not $r.ok) { Send-Json $stream 500 @{ error = $r.error }; return }
    Send-Bytes $stream 200 'application/pdf' $r.bytes @{ 'Content-Disposition' = 'attachment; filename="antirisk-report.pdf"' }
  } catch {
    Send-Json $stream 500 @{ error = $_.Exception.Message }
  }
}

# ---------- OCR ----------
function Handle-Ocr($stream, [byte[]]$body) {
  if (-not $body -or $body.Length -lt 5) { Send-Json $stream 400 @{ error = 'Файл не передан или пуст' }; return }
  try {
    $pages = Invoke-WindowsOcrPdf $body
    Send-Json $stream 200 @{ ok = $true; pages = @($pages) }
  } catch {
    $msg = $_.Exception.Message
    if ($msg -like 'Слишком много страниц*') {
      Send-Json $stream 422 @{ error = ($msg + '. Разбейте файл на части до 80 страниц или загрузите выписку с текстовым слоем.') }
    } else {
      Send-Json $stream 500 @{ error = $msg }
    }
  }
}

# ---------- Обновления ----------
function Parse-SemVer([string]$s) {
  if (-not $s) { return $null }
  $m = [regex]::Match($s.Trim(), '^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?$')
  if (-not $m.Success) { return $null }
  $minor = 0; $patch = 0
  if ($m.Groups[2].Success) { $minor = [int]$m.Groups[2].Value }
  if ($m.Groups[3].Success) { $patch = [int]$m.Groups[3].Value }
  return @([int]$m.Groups[1].Value, $minor, $patch)
}

function Compare-SemVer($a, $b) {
  if (-not $a -or -not $b) { return 0 }
  for ($i = 0; $i -lt 3; $i++) {
    if ($a[$i] -ne $b[$i]) { return ($a[$i] - $b[$i]) }
  }
  return 0
}

function Invoke-UpdateCheck {
  $current = $Version
  try {
    try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch {}
    $r = Invoke-RestMethod -Uri $UpdateUrl -TimeoutSec 15 -Headers @{
      'User-Agent' = 'AntiriskBankPS/' + $Version
      'Accept' = 'application/vnd.github+json'
    }
    $tag = [string]$r.tag_name
    if (-not $tag) { return @{ ok = $false; error = 'В ответе нет tag_name' } }
    $ver = $tag -replace '^v', ''
    $cur = Parse-SemVer $current
    $rem = Parse-SemVer $ver
    $available = $false
    if ($cur -and $rem) { $available = ((Compare-SemVer $rem $cur) -gt 0) }
    return @{ ok = $true; available = $available; current = $current; version = $ver; tag = $tag }
  } catch {
    $msg = $_.Exception.Message
    if ($_.Exception.InnerException) { $msg = $_.Exception.InnerException.Message }
    return @{ ok = $false; error = $msg }
  }
}

function Handle-UpdateApply($stream) {
  $tmpDir = $null
  try {
    try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch {}
    $headers = @{ 'User-Agent' = 'AntiriskBankPS/' + $Version; 'Accept' = 'application/vnd.github+json' }
    $rel = Invoke-RestMethod -Uri $UpdateUrl -TimeoutSec 20 -Headers $headers
    $tag = [string]$rel.tag_name
    if (-not $tag) { Send-Json $stream 200 @{ ok = $false; error = 'В ответе GitHub нет tag_name' }; return }
    $ver = $tag -replace '^v', ''
    $cur = Parse-SemVer $Version
    $rem = Parse-SemVer $ver
    if (-not ($cur -and $rem) -or ((Compare-SemVer $rem $cur) -le 0)) {
      Send-Json $stream 200 @{ ok = $false; error = ('Версия актуальна (' + $Version + ')') }
      return
    }
    $asset = $null
    foreach ($a in @($rel.assets)) {
      if ($a -and ([string]$a.name -match ('^ANTIRISK-BANK-PS-' + [regex]::Escape($ver) + '\.zip$'))) { $asset = $a; break }
    }
    if (-not $asset) {
      Send-Json $stream 200 @{ ok = $false; error = ('В релизе не найден архив ANTIRISK-BANK-PS-' + $ver + '.zip') }
      return
    }
    $url = [string]$asset.browser_download_url
    if (-not $url) { Send-Json $stream 200 @{ ok = $false; error = 'В релизе нет ссылки на архив' }; return }

    $tmpDir = Join-Path $env:TEMP ('antirisk-update-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $tmpDir | Out-Null
    $zipPath = Join-Path $tmpDir 'update.zip'
    Invoke-WebRequest -Uri $url -OutFile $zipPath -TimeoutSec 180 -UseBasicParsing -Headers @{ 'User-Agent' = 'AntiriskBankPS/' + $Version }
    if ($asset.size -and ((Get-Item -LiteralPath $zipPath).Length -ne [int64]$asset.size)) {
      throw 'Размер скачанного архива не совпал с указанным в релизе'
    }
    $extractDir = Join-Path $tmpDir 'extract'
    Expand-Archive -LiteralPath $zipPath -DestinationPath $extractDir -Force

    # Корень архива: папка с server.ps1 (АНТИРИСК-BANK-PS-x.y.z) либо сам каталог распаковки
    $src = $null
    if (Test-Path -LiteralPath (Join-Path $extractDir 'server.ps1')) { $src = $extractDir }
    else {
      $d = Get-ChildItem -LiteralPath $extractDir -Directory | Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'server.ps1') } | Select-Object -First 1
      if ($d) { $src = $d.FullName }
    }
    if (-not $src) { throw 'В архиве обновления нет server.ps1' }
    if (-not (Test-Path -LiteralPath (Join-Path $src 'public\index.html'))) { throw 'В архиве обновления нет public\index.html' }
    $newText = Get-Content -LiteralPath (Join-Path $src 'server.ps1') -Raw -Encoding UTF8
    if ($newText.IndexOf("`$Version = '" + $ver + "'") -lt 0) { throw 'Версия в архиве не совпадает с тегом релиза' }

    # Резервная копия текущих файлов в backup\<версия>, затем замена
    $bk = Join-Path $Root ('backup\' + $Version)
    if (-not (Test-Path -LiteralPath $bk)) { New-Item -ItemType Directory -Path $bk -Force | Out-Null }
    foreach ($n in @('server.ps1','start.bat','start-debug.bat','start-foreground.bat','README.md')) {
      $p = Join-Path $Root $n
      if (Test-Path -LiteralPath $p) { Copy-Item -LiteralPath $p -Destination $bk -Force }
    }
    foreach ($dn in @('public','tools')) {
      $p = Join-Path $Root $dn
      if (Test-Path -LiteralPath $p) {
        $bDst = Join-Path $bk $dn
        if (Test-Path -LiteralPath $bDst) { Copy-Item -Path (Join-Path $p '*') -Destination $bDst -Recurse -Force }
        else { Copy-Item -LiteralPath $p -Destination $bk -Recurse -Force }
      }
    }
    foreach ($n in @('server.ps1','start.bat','start-debug.bat','start-foreground.bat','README.md','public','tools')) {
      $from = Join-Path $src $n
      if (-not (Test-Path -LiteralPath $from)) { continue }
      $to = Join-Path $Root $n
      if (Test-Path -LiteralPath $from -PathType Container) {
        # существующую папку обновляем по содержимому: Copy-Item папки в папку создал бы вложенную
        if (Test-Path -LiteralPath $to -PathType Container) { Copy-Item -Path (Join-Path $from '*') -Destination $to -Recurse -Force }
        else { Copy-Item -LiteralPath $from -Destination $to -Recurse -Force }
      } else { Copy-Item -LiteralPath $from -Destination $to -Force }
    }
    Send-Json $stream 200 @{ ok = $true; version = $ver; previous = $Version; note = 'Перезапустите программу: закройте окно и снова запустите start.bat' }
  } catch {
    $msg = $_.Exception.Message
    if ($_.Exception.InnerException) { $msg = $_.Exception.InnerException.Message }
    Send-Json $stream 200 @{ ok = $false; error = $msg }
  } finally {
    if ($tmpDir -and (Test-Path -LiteralPath $tmpDir)) { try { Remove-Item -LiteralPath $tmpDir -Recurse -Force } catch {} }
  }
}

# ---------- Страницы ----------
$script:LegalHtml = @'
<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>АНТИРИСК — правовая информация</title>
<style>
*{box-sizing:border-box}
body{margin:0;min-height:100vh;font-family:"Segoe UI",Tahoma,sans-serif;color:#16202B;background:linear-gradient(172deg,#4CABDA 0%,#2E82BC 46%,#14527E 100%);padding:40px 24px}
.wrap{max-width:820px;margin:0 auto;background:#fff;border-radius:16px;padding:36px 40px;box-shadow:0 30px 70px -20px rgba(0,0,0,.45)}
h2{margin:0 0 6px;font-size:21px;color:#1B3A5C}
.sub{margin:0 0 22px;font-size:13px;color:#5B6B7C}
.legal p{margin:0 0 14px;font-size:14px;line-height:1.7;color:#333}
.legal p:last-child{margin-bottom:0}
.back{display:inline-block;margin-top:24px;padding:11px 24px;border-radius:9px;background:#1B3A5C;color:#fff;text-decoration:none;font-weight:700;font-size:13.5px}
.back:hover{background:#14375A}
</style></head><body><div class="wrap">
<h2>Правовая информация</h2>
<p class="sub">Условия использования программы «АНТИРИСК»</p>
<div class="legal">
<p>Исключительное право на программу «АНТИРИСК» принадлежит Рождественскому Владимиру Анатольевичу.</p>
<p>Уведомление относится к программе «АНТИРИСК», её собственному исходному коду и документации.</p>
<p>Без письменного разрешения правообладателя не допускаются копирование, изменение, распространение программы, передача её копий третьим лицам и развёртывание самостоятельных экземпляров, за исключением случаев, предусмотренных законом.</p>
<p>Обычная работа через предоставленный веб-интерфейс, включая необходимую для неё загрузку файлов браузером, а также сохранение и использование сформированных отчётов разрешены в пределах предоставленного доступа. Доступ к сервису не означает передачу исключительного права на программу.</p>
<p>Сторонние библиотеки, шрифты, модели и другие компоненты сохраняют собственные лицензии и указания правообладателей. Настоящее уведомление их не изменяет.</p>
<p>Проверки и использование полученных сведений допускаются только при наличии законных оснований.</p>
</div>
<a class="back" href="/">На главную</a>
</div></body></html>
'@

$script:AboutHtml = @'
<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>АНТИРИСК — сведения о продукте</title>
<style>
*{box-sizing:border-box}
body{margin:0;min-height:100vh;font-family:"Segoe UI",Tahoma,sans-serif;color:#16202B;background:linear-gradient(172deg,#4CABDA 0%,#2E82BC 46%,#14527E 100%);padding:40px 24px}
.wrap{max-width:820px;margin:0 auto;background:#fff;border-radius:16px;padding:36px 40px;box-shadow:0 30px 70px -20px rgba(0,0,0,.45)}
h2{margin:0 0 6px;font-size:21px;color:#1B3A5C}
.about-ver{font-size:15px;font-weight:800;color:#2E5C8A;margin:18px 0 4px;letter-spacing:.4px}
.about-ver-sub{font-size:12.5px;color:#7A8A99;margin-bottom:18px}
.legal p{margin:0 0 14px;font-size:14px;line-height:1.7;color:#333}
.legal p:last-child{margin-bottom:0}
.back{display:inline-block;margin-top:24px;padding:11px 24px;border-radius:9px;background:#1B3A5C;color:#fff;text-decoration:none;font-weight:700;font-size:13.5px}
.back:hover{background:#14375A}
</style></head><body><div class="wrap">
<h2>Сведения о продукте</h2>
<p class="legal">АНТИРИСК — проверка банковских выписок по расчётным счетам: анализ поступлений и списаний, риск-оценка, аномалии. Итог проверки сводится в отчёт.</p>
<p class="legal">Всё выполняется локально на этом компьютере. Данные никуда не отправляются: сервер слушает только адрес 127.0.0.1.</p>
<div class="about-ver">АНТИРИСК</div>
<div class="about-ver-sub">Веб-версия Bank Analyzer (PowerShell)</div>
<a class="back" href="/">На главную</a>
</div></body></html>
'@

$script:ShutdownHtml = @'
<!doctype html><html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>АНТИРИСК — работа завершена</title>
<style>
body{margin:0;background:#E9F1FA;color:#1A1A1A;font-family:'Segoe UI','Segoe UI Variable',Roboto,Arial,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh}
.card{max-width:480px;margin:24px;padding:36px 32px;background:#fff;border-radius:14px;box-shadow:0 6px 18px rgba(0,0,0,.10);text-align:center;border:1px solid #E6EBF1}
.ico{font-size:52px;line-height:1}
h1{font-size:22px;margin:16px 0 8px;color:#0F3460}
p{font-size:15px;color:#555;margin:0 0 22px;line-height:1.5}
.btn{display:inline-block;background:#0F3460;color:#fff;border:0;border-radius:8px;padding:12px 26px;font-size:15px;font-weight:600;font-family:inherit;cursor:pointer}
.btn:hover{background:#14406e}
</style></head>
<body>
<div class="card">
  <div class="ico">&#10004;</div>
  <h1>Работа программы завершена</h1>
  <p>Программа «АНТИРИСК» остановлена. Эту вкладку можно закрыть.</p>
  <button type="button" class="btn" onclick="window.close()">Закрыть вкладку</button>
</div>
</body></html>
'@

$script:FormatsJson = @'
{"formats":[{"id":"sber-business","name":"СберБизнес","kind":"pdf","description":"Выписка СберБизнес (PDF). Проводки: дата, счёт, дебет/кредит, № документа, ВО, банк (БИК), назначение."},{"id":"vtb","name":"ВТБ","kind":"pdf","description":"Выписка ВТБ (PDF). Сводная таблица: Дата, №, ВО, ИНН, БИК, Счёт, наименование, Дебет/Кредит, назначение."},{"id":"tbank","name":"Т-Банк","kind":"pdf","description":"Выписка Т-Банка (PDF). Проводки блочные: Дата, Вид, Номер, Корреспондент, Содержание, сумма."},{"id":"ozon","name":"Озон Банк","kind":"pdf","description":"Выписка Озон Банка (PDF). Таблица: Дата, Номер, Дебет/Кредит, контрагент, назначение."},{"id":"tochka","name":"Банк Точка","kind":"pdf","description":"Выписка Банка Точка (PDF). Проводки блочные: Номер, контрагент, Дебет/Кредит, назначение."},{"id":"uralsib","name":"Уралсиб","kind":"pdf","description":"Выписка ПАО «БАНК УРАЛСИБ» (PDF). Проводки: №, даты, наименование корреспондента и счёт/ИНН/БИК/сумма, многострочное назначение. Направление калибруется по «Обороты»."},{"id":"raiffeisen","name":"Райффайзенбанк","kind":"pdf","description":"Выписка Райффайзенбанка (PDF). Двуязычный табличный формат со счёт-данными и назначением."},{"id":"alfa","name":"Альфа-Банк","kind":"pdf","description":"Выписка Альфа-Банка (PDF). Проводки блочные: Дата, Номер, Дебет/Кредит, контрагент, банк, назначение."},{"id":"nstan","name":"Национальный стандарт","kind":"pdf","description":"Выписка АО Банк «Национальный стандарт» (PDF). Проводки блочные: документ, дата, корреспондент, оборот, назначение."},{"id":"unicredit","name":"ЮниКредит Банк","kind":"pdf","description":"Выписка АО «ЮниКредит Банк» (PDF). Формат STATEMENT OF ACCOUNT: №, дата, № документа, референс, корр. счёт и ИНН, счёт, БИК, контрагент, сумма, назначение; направление — по итогам страницы «Итого обороты по дебету/кредиту»."},{"id":"ce-1c","name":"1CClientBankExchange","kind":"txt","description":"Текстовая выписка формата 1CClientBankExchange (Альфа-Бизнес, ВТБ, Сбербанк Бизнес Онлайн и др.). Секции документов с реквизитами."},{"id":"text-1c","name":"TXT / 1С","kind":"txt","description":"Текстовая выписка (1С или свободный текст). Задел: парсер добавляется позже."}],"pdfRuntime":true}
'@

# ---------- Обработка запроса ----------
# Защита от запросов с чужих страниц (CSRF / DNS rebinding): POST принимаем
# только со своего origin — 127.0.0.1:PORT или localhost:PORT.
function Test-SameOriginRequest($req) {
  $headers = $req.headers
  $allowed = @("127.0.0.1:$Port", "localhost:$Port")
  if ($headers.ContainsKey('host')) {
    $h = ([string]$headers['host']).ToLowerInvariant()
    if ($allowed -notcontains $h) { return $false }
  }
  if ($headers.ContainsKey('origin')) {
    $o = ([string]$headers['origin']).ToLowerInvariant()
    $ok = $false
    foreach ($a in $allowed) { if ($o -eq ('http://' + $a)) { $ok = $true; break } }
    if (-not $ok) { return $false }
  }
  if ($headers.ContainsKey('sec-fetch-site')) {
    $fs = ([string]$headers['sec-fetch-site']).ToLowerInvariant()
    if ($fs -ne 'same-origin' -and $fs -ne 'none') { return $false }
  }
  return $true
}

function Handle-Client($client) {
  $req = Read-HttpRequest $client
  if (-not $req) { return }
  $s = $req.stream
  $m = $req.method
  $p = $req.path
  if ($m -ne 'GET' -and -not (Test-SameOriginRequest $req)) {
    Send-Json $s 403 @{ error = 'Запрос отклонён: разрешены только локальные запросы этой страницы' }
    return
  }
  if ($req.tooLarge) {
    Send-Json $s 413 @{ error = 'Слишком большой размер запроса' }
    return
  }
  if ($m -eq 'GET' -and $p -eq '/api/formats') {
    Send-Bytes $s 200 'application/json; charset=utf-8' ([System.Text.Encoding]::UTF8.GetBytes($script:FormatsJson)) $null
    return
  }
  if ($m -eq 'POST' -and $p -eq '/api/ocr') { Handle-Ocr $s $req.body; return }
  if ($m -eq 'POST' -and $p -eq '/api/pdf') { Handle-PdfExport $s $req.body $req.headers; return }
  if ($m -eq 'GET' -and $p -eq '/legal') { Send-Html $s 200 $script:LegalHtml; return }
  if ($m -eq 'GET' -and $p -eq '/about') { Send-Html $s 200 $script:AboutHtml; return }
  if ($m -eq 'POST' -and $p -eq '/shutdown') {
    Send-Html $s 200 $script:ShutdownHtml
    $script:Stop = $true
    return
  }
  if ($m -eq 'POST' -and $p -eq '/update-check') { Send-Json $s 200 (Invoke-UpdateCheck); return }
  if ($m -eq 'POST' -and $p -eq '/update-apply') { Handle-UpdateApply $s; return }
  if ($m -eq 'GET') { Handle-Static $s $p; return }
  Send-Bytes $s 405 'text/plain; charset=utf-8' ([System.Text.Encoding]::ASCII.GetBytes('Method not allowed')) $null
}

# ---------- Запуск ----------
# Автоопределение свободного порта: 8090..8109 (если 8090 занят, например,
# платформой АНТИРИСК PLUS или службой HTTP.sys, берём следующий свободный).
# start.bat читает фактический порт из server.port и открывает браузер по нему.
$listener = $null
$maxPort = $BasePort + 19
for ($cand = $BasePort; $cand -le $maxPort; $cand++) {
  try {
    $l = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $cand)
    $l.ExclusiveAddressUse = $true
    $l.Start()
    $listener = $l
    $Port = $cand
    break
  } catch {
    # порт занят (в т.ч. EACCES, когда его удерживает HTTP.sys) — пробуем следующий
  }
}
if (-not $listener) {
  Write-Host ("[start] ports " + $BasePort + "-" + $maxPort + " are busy - server not started.")
  exit 1
}
try {
  [System.IO.File]::WriteAllText((Join-Path $Root 'server.port'), [string]$Port, [System.Text.Encoding]::ASCII)
} catch {}

Write-Host ("Bank Analyzer PS // started: http://127.0.0.1:" + $Port)
Write-Host ("Version: " + $Version)

while (-not $script:Stop) {
  $client = $null
  try {
    $client = $listener.AcceptTcpClient()
  } catch {
    if ($script:Stop) { break }
    Start-Sleep -Milliseconds 100
    continue
  }
  try {
    Handle-Client $client
  } catch {
    # ошибка одного запроса не роняет сервер
  } finally {
    try { $client.Close() } catch {}
  }
}

try { $listener.Stop() } catch {}
