param(
    [Parameter(Mandatory=$true)][int]$OwnerProcess,
    [Parameter(Mandatory=$true)][string]$Title,
    [string]$FilePath,
    [switch]$Cancel
)
$ErrorActionPreference = 'Stop'
if (!$Cancel -and (!$FilePath -or ![IO.Path]::IsPathRooted($FilePath) -or !(Test-Path -LiteralPath ([IO.Path]::GetDirectoryName($FilePath)) -PathType Container))) { throw 'Use an absolute fixture file path with an existing parent.' }
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class NativeAudioFileDialog {
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr window, uint message, IntPtr wParam, string text);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string className, string title);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
    [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr window, uint command);
}
"@
$deadline = [DateTime]::UtcNow.AddSeconds(15)
do {
    $handle = [NativeAudioFileDialog]::FindWindow([NullString]::Value, $Title)
    [uint32]$actual = 0
    if ($handle -ne [IntPtr]::Zero) { [void][NativeAudioFileDialog]::GetWindowThreadProcessId($handle, [ref]$actual) }
    if ($actual -ne $OwnerProcess) { Start-Sleep -Milliseconds 100 }
} until ($actual -eq $OwnerProcess -or [DateTime]::UtcNow -ge $deadline)
if ($actual -ne $OwnerProcess) { throw "Owned fixture file dialog did not open: $Title" }
[uint32]$parentProcess = 0
[void][NativeAudioFileDialog]::GetWindowThreadProcessId([NativeAudioFileDialog]::GetWindow($handle, 4), [ref]$parentProcess)
if ($parentProcess -ne $OwnerProcess) { throw 'File dialog does not belong to the fixture editor.' }
if ($Cancel) {
    if (![NativeAudioFileDialog]::PostMessage($handle, 0x0111, [IntPtr]2, [IntPtr]0)) { throw 'Could not cancel the owned file picker.' }
    return
}
$dialog = [System.Windows.Automation.AutomationElement]::FromHandle($handle)
$fieldsDeadline = [DateTime]::UtcNow.AddSeconds(5)
do {
$edits = $dialog.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
$filename = @($edits | Where-Object { $_.Current.AutomationId -in @('1148','1001') -and $_.Current.ClassName -eq 'Edit' -and $_.Current.NativeWindowHandle -ne 0 })
if ($filename.Count -lt 1) { Start-Sleep -Milliseconds 100 }
} until ($filename.Count -ge 1 -or [DateTime]::UtcNow -ge $fieldsDeadline)
if ($filename.Count -ne 1) { throw ('Expected filename edit: ' + (($edits | Where-Object { $_.Current.ClassName -match 'Edit|Combo' } | ForEach-Object { $_.Current.Name + '/' + $_.Current.AutomationId + '/' + $_.Current.ClassName }) -join ', ')) }
# These native edit controls expose no ValuePattern on this Windows host.
# Address only the observed filename control in the verified fixture-owned dialog.
$editHandle = [IntPtr]$filename[0].Current.NativeWindowHandle
if ([NativeAudioFileDialog]::SendMessage($editHandle, 0x000C, [IntPtr]::Zero, $FilePath) -eq [IntPtr]::Zero) { throw 'Could not set the fixture filename.' }
if (![NativeAudioFileDialog]::PostMessage($handle, 0x0111, [IntPtr]1, [IntPtr]::Zero)) { throw 'Could not confirm the owned file picker.' }
