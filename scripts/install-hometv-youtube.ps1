[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$FirefoxPath,
    [Parameter(Mandatory)][string]$FirefoxProfilePath,
    [Parameter(Mandatory)][string]$BridgePath
)

$ErrorActionPreference = 'Stop'
$firefox = Get-Item -LiteralPath $FirefoxPath
$profile = Get-Item -LiteralPath $FirefoxProfilePath
$bridge = Get-Item -LiteralPath $BridgePath
if ($firefox.Name -ne 'firefox.exe' -or $firefox.VersionInfo.ProductName -notmatch '^Firefox\b') {
    throw 'Specify an installed Mozilla Firefox executable.'
}
if (!$profile.PSIsContainer -or !(Test-Path -LiteralPath (Join-Path $profile.FullName 'prefs.js') -PathType Leaf)) {
    throw 'Specify the directory of an existing Firefox profile.'
}
if ($bridge.Name -ne 'HomeTV.YouTube.exe' -or $bridge.PSIsContainer) {
    throw 'Specify the built HomeTV.YouTube.exe bridge.'
}

$destination = Join-Path $env:LOCALAPPDATA 'HomeTV\YouTube'
$executable = Join-Path $destination $bridge.Name
$protocolPath = 'Software\Classes\hometv-youtube'
$description = 'URL:HomeTV YouTube Launcher'
$command = '"' + $executable + '" "%1"'
$existing = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($protocolPath)
if ($existing) {
    try {
        $open = $existing.OpenSubKey('shell\open\command')
        try {
            if ($existing.GetValue('') -ne $description -or ($open -and $open.GetValue('') -ne $command)) {
                throw 'The HomeTV YouTube URI is already registered to a different handler.'
            }
        } finally { if ($open) { $open.Dispose() } }
    } finally { $existing.Dispose() }
}

New-Item -ItemType Directory -Force -Path $destination | Out-Null
Copy-Item -LiteralPath $bridge.FullName -Destination $executable
$key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($protocolPath)
try {
    $key.SetValue('', $description)
    $key.SetValue('URL Protocol', '')
    $key.SetValue('FirefoxExecutable', $firefox.FullName)
    $key.SetValue('FirefoxProfile', $profile.FullName)
    $open = $key.CreateSubKey('shell\open\command')
    try { $open.SetValue('', $command) }
    finally { $open.Dispose() }
} finally { $key.Dispose() }
Write-Output 'Registered the HomeTV-only YouTube launcher for the current Windows user.'
