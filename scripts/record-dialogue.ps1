param([string]$OutputDirectory = (Join-Path $PSScriptRoot '../.audio-work'))
$ErrorActionPreference = 'Stop'
$directory = [System.IO.Directory]::CreateDirectory($OutputDirectory).FullName
$dialogue = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'dialogue.json') -Raw -Encoding UTF8 | ConvertFrom-Json
foreach ($line in $dialogue) {
    $voice = New-Object -ComObject SAPI.SpVoice
    $token = New-Object -ComObject SAPI.SpObjectToken
    $token.SetId('HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Speech_OneCore\Voices\Tokens\MSTTS_V110_zhCN_' + $line.speaker + 'M')
    $voice.Voice = $token
    $voice.Rate = if ($line.speaker -eq 'Kangkang') { 1 } else { 0 }
    $audioFile = New-Object -ComObject SAPI.SpFileStream
    $audioFile.Open((Join-Path $directory ($line.id + '.wav')), 3)
    try {
        $voice.AudioOutputStream = $audioFile
        $null = $voice.Speak($line.text)
    } finally {
        $audioFile.Close()
    }
}
