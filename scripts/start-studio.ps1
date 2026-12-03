$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root

$candidates = @()
$runtimePackage = Get-AppxPackage -Name 'OpenAI.CodexPrimaryRuntime*' -ErrorAction SilentlyContinue | Select-Object -First 1
if ($runtimePackage) {
    $candidates += Join-Path $runtimePackage.InstallLocation 'dependencies\python\python.exe'
}
$candidates += Join-Path $env:LOCALAPPDATA 'Programs\Python\Python312\python.exe'
$candidates += Join-Path $env:ProgramFiles 'Python312\python.exe'
$python = $candidates | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
if (-not $python) {
    Write-Host 'Install 64-bit Python 3.12 from https://www.python.org/downloads/ in the default location and run this launcher again.'
    exit 1
}

$network = Get-ItemProperty -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
if (-not $env:HTTPS_PROXY -and $network.ProxyEnable -and $network.ProxyServer -match '^[^;=]+:\d+$') {
    $env:HTTPS_PROXY = 'http://' + $network.ProxyServer
    $env:HTTP_PROXY = $env:HTTPS_PROXY
}
$env:NO_PROXY = (@($env:NO_PROXY, 'localhost', '127.0.0.1') | Where-Object { $_ }) -join ','
$env:PYTHONUTF8 = '1'
$cache = Join-Path $root '.model-cache'
$packages = Join-Path $cache 'runtime'
$stamp = Join-Path $packages '.studio-requirements'
$requirements = Join-Path $root 'requirements-studio.txt'
$fingerprint = (Get-FileHash -LiteralPath $requirements).Hash
$env:PYTHONPATH = $packages
if (-not (Test-Path -LiteralPath $stamp) -or (Get-Content -LiteralPath $stamp -Raw).Trim() -ne $fingerprint) {
    Write-Host 'Preparing the transcription runtime. The first setup needs an internet connection.'
    & $python -m pip install --disable-pip-version-check --upgrade --no-compile --target $packages -r $requirements
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    Set-Content -LiteralPath $stamp -Value $fingerprint -Encoding ASCII
}
& $python (Join-Path $root 'scripts\studio.py') --model-dir $cache --open
exit $LASTEXITCODE
