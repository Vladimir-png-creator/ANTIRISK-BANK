param(
  [Parameter(Mandatory = $true)][Alias('Images')][string]$ImageList
)
# Распознавание текста на PNG через Windows OCR (WinRT).
# Вход: пути к PNG, разделённые ";". Выход: JSON [{"file","text"},...]
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation.UniversalApiContract, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation.UniversalApiContract, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Foundation.UniversalApiContract, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.DataWriter, Windows.Foundation.UniversalApiContract, ContentType = WindowsRuntime]

$Images = $ImageList.Split(';') | Where-Object { $_ }

function Await($WinRtTask, $ResultType) {
  $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
      $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
      $_.GetParameters()[0].ParameterType.IsGenericType -and
      $_.GetParameters()[0].ParameterType.GetGenericTypeDefinition().FullName -eq 'Windows.Foundation.IAsyncOperation`1' })[0]
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
  $netTask.Result
}

$rus = $null
foreach ($l in [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages) {
  if ($l.LanguageTag -eq 'ru') { $rus = $l; break }
}
if (-not $rus) { $rus = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages[0] }
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($rus)

$result = @()
foreach ($img in $Images) {
  try {
    $bytes = [System.IO.File]::ReadAllBytes($img)
    $stream = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
    $writer = New-Object Windows.Storage.Streams.DataWriter($stream)
    $writer.WriteBytes($bytes)
    $null = Await ($writer.StoreAsync()) ([uint32])
    $writer.DetachStream() | Out-Null
    $stream.Seek(0) | Out-Null
    $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $sb = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $recResult = Await ($engine.RecognizeAsync($sb)) ([Windows.Media.Ocr.OcrResult])
    $text = [string]$recResult.Text
    $stream.Dispose()
    $result += [pscustomobject]@{ file = $img; text = $text }
  } catch {
    $result += [pscustomobject]@{ file = $img; text = "[OCR ERROR] " + $_.Exception.Message }
  }
}
$json = $result | ConvertTo-Json -Compress -Depth 3
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Write-Output $json