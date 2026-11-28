param(
    [Parameter(Mandatory)][string]$ChromePath,
    [Parameter(Mandatory)][string]$ProfilePath,
    [Parameter(Mandatory)][ValidatePattern('^[a-p]{32}$')][string]$AppId
)

$ErrorActionPreference = 'Stop'
$ChromePath = (Resolve-Path -LiteralPath $ChromePath).Path
$ProfilePath = (Resolve-Path -LiteralPath $ProfilePath).Path
$profilePattern = '(?i)(?:^|\s|")--user-data-dir="?'+[regex]::Escape($ProfilePath)+'(?:"|\s|$)'
$chromeArgs = '--user-data-dir="' + $ProfilePath + '" --enable-features=IsolatedWebApps,IsolatedWebAppDevMode'

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class HomeTVForeground {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
}
'@
$ui = [Windows.Automation.AutomationElement]
$top = [Windows.Automation.TreeScope]::Children
$descendants = [Windows.Automation.TreeScope]::Descendants
$navMarker = [Windows.Automation.PropertyCondition]::new($ui::NameProperty,'Rejected')
$appName = [Windows.Automation.PropertyCondition]::new($ui::NameProperty,'HomeTV Library')
$updateButton = [Windows.Automation.PropertyCondition]::new($ui::NameProperty,'Update')
$addressBar = [Windows.Automation.PropertyCondition]::new($ui::NameProperty,'Address and search bar')
$registryUrl = 'chrome://iwa-dev/'

function Get-ProfileBrowser {
    Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object {
        $_.CommandLine -match $profilePattern -and $_.CommandLine -notmatch '--type='
    }
}

function Get-ProfileWindows([int]$BrowserId) {
    $process = [Windows.Automation.PropertyCondition]::new($ui::ProcessIdProperty,$BrowserId)
    $window = [Windows.Automation.PropertyCondition]::new($ui::ControlTypeProperty,[Windows.Automation.ControlType]::Window)
    $ui::RootElement.FindAll($top,[Windows.Automation.AndCondition]::new($process,$window)) |
        Where-Object { $_.Current.NativeWindowHandle -ne 0 }
}

function Wait-ForWindow([int]$BrowserId,[scriptblock]$Matches,[int]$Seconds) {
    $timer = [Diagnostics.Stopwatch]::StartNew()
    do {
        foreach ($window in (Get-ProfileWindows $BrowserId)) {
            if (& $Matches $window) { return $window }
        }
        Start-Sleep -Milliseconds 200
    } while ($timer.Elapsed.TotalSeconds -lt $Seconds)
}

function Start-Library {
    Start-Process -FilePath $ChromePath -ArgumentList ($chromeArgs + ' --app-id=' + $AppId)
}

function Open-Registry($Window) {
    $handle = [IntPtr]$Window.Current.NativeWindowHandle
    $address = $Window.FindFirst($descendants,$addressBar)
    if (!$address) { throw 'The HomeTV startup window has no Chrome address bar.' }
    [void][HomeTVForeground]::SetForegroundWindow($handle)
    $address.SetFocus()
    $value = $address.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
    $value.SetValue($registryUrl)
    if ([HomeTVForeground]::GetForegroundWindow() -ne $handle -or $value.Current.Value -ne $registryUrl) {
        throw 'The HomeTV startup window lost focus.'
    }
    [Windows.Forms.SendKeys]::SendWait('{ENTER}')
}

$ready = {
    param($window)
    $window.Current.Name -eq 'HomeTV Library' -and $null -ne $window.FindFirst($descendants,$navMarker)
}
$registryTab = {
    param($window)
    $window.Current.Name -like 'IWA Developer Tool - *'
}

$launchLock = [Threading.Mutex]::new($false, 'Local\HomeTV-IWA-' + $AppId)
$bootstrap = $null
$acquired = $false
try {
    try { $acquired = $launchLock.WaitOne(0) }
    catch [Threading.AbandonedMutexException] { $acquired = $true }
    if (!$acquired) { return }

    $browsers = @(Get-ProfileBrowser)
    if ($browsers.Count -gt 1) { throw 'More than one Chrome browser process matched the HomeTV profile.' }
    if ($browsers.Count) {
        $browserId = [int]$browsers[0].ProcessId
        $readyWindow = Get-ProfileWindows $browserId | Where-Object { & $ready $_ } | Select-Object -First 1
        if ($readyWindow) { Start-Library; return }
        $priorHandles = @(Get-ProfileWindows $browserId | ForEach-Object { $_.Current.NativeWindowHandle })
    } else {
        $priorHandles = @()
    }

    # The app-only cold launch can stall before committing its first document.
    # Open Chrome's installed-app registry and wait for HomeTV to appear.
    $warmup = Start-Process -FilePath $ChromePath -ArgumentList ($chromeArgs + ' --new-window') -PassThru
    if (!$browsers.Count) { $browserId = $warmup.Id }
    $bootstrap = Wait-ForWindow $browserId {
        param($window)
        $window.Current.NativeWindowHandle -notin $priorHandles -and $window.Current.Name -like 'New Tab - *'
    } 12
    if (!$bootstrap) { throw 'The HomeTV Chrome profile did not open its startup tab.' }

    Open-Registry $bootstrap
    $bootstrapHandle = $bootstrap.Current.NativeWindowHandle
    $registry = Wait-ForWindow $browserId {
        param($window)
        $window.Current.NativeWindowHandle -eq $bootstrapHandle -and (& $registryTab $window) -and
            $null -ne $window.FindFirst($descendants,$appName) -and $null -ne $window.FindFirst($descendants,$updateButton)
    } 12
    if (!$registry) { throw 'Chrome did not list the installed HomeTV app.' }

    Start-Library
    if (!(Wait-ForWindow $browserId $ready 18)) { throw 'HomeTV Library did not finish loading.' }
} finally {
    try {
        if ($bootstrap -and $bootstrap.Current.ProcessId -eq $browserId -and (& $registryTab $bootstrap)) {
            $bootstrap.GetCurrentPattern([Windows.Automation.WindowPattern]::Pattern).Close()
        }
    } finally {
        if ($acquired) { $launchLock.ReleaseMutex() }
        $launchLock.Dispose()
    }
}
