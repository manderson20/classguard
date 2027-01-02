# Tries the Windows app on a real Windows with testserver as the ClassGuard
# server. A student signs in over Remote Desktop, from this PC to itself, in a
# window of the administrator who runs this. For GitHub's machines only: it
# makes an account and turns on Remote Desktop.
#   windows.ps1 <folder with the build> <folder for pictures>
param([string]$Build, [string]$Pictures)
$ErrorActionPreference = 'Stop'
$api = 'http://127.0.0.1:8088/test'
$passed = 0
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @'
using System; using System.Runtime.InteropServices; using System.Text;
public struct Box { public int L, T, R, B; }
public struct Spot { public int X, Y; }
public static class Win {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr w);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr w, int how);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr w, int x, int y, int cx, int cy, bool paint);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr w, out Box b);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr w, ref Spot p);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint f, UIntPtr e);
  [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint code, uint type);
  [DllImport("user32.dll")] public static extern short VkKeyScan(char c);
}
'@
[void][Win]::SetProcessDPIAware()

function State { Invoke-RestMethod $api }
function Tell($what) { [void](Invoke-RestMethod $api -Method Post -Body ($what | ConvertTo-Json -Depth 6 -Compress)) }
function Picture($name) {
  $b = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $img = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  $g = [System.Drawing.Graphics]::FromImage($img)
  try { $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size); $img.Save("$Pictures\$name.png") } catch { Write-Host "no picture: $_" }
  $g.Dispose(); $img.Dispose()
}
function WaitFor($seconds, $what, [scriptblock]$test) {
  $until = (Get-Date).AddSeconds($seconds)
  while ($true) {
    $ok = $false; try { $ok = & $test } catch { }
    if ($ok) { $script:passed++; Write-Host "ok $passed - $what"; return }
    if ((Get-Date) -gt $until) {
      Write-Host "FAILED: $what"; State | ConvertTo-Json -Depth 8 | Write-Host
      query session | Write-Host
      Get-Content "$env:ProgramData\ClassGuard\classguard.log" -Tail 40 -ErrorAction SilentlyContinue | Write-Host
      Picture failed; exit 1
    }
    Start-Sleep -Milliseconds 300
  }
}
# The student's window, and where its picture starts on this screen.
function Window { (Get-Process mstsc | Where-Object MainWindowHandle -ne 0 | Select-Object -First 1).MainWindowHandle }
function Area {
  $w = Window; $b = New-Object Box; $p = New-Object Spot
  [void][Win]::GetClientRect($w, [ref]$b); [void][Win]::ClientToScreen($w, [ref]$p)
  @{ X = $p.X; Y = $p.Y; W = $b.R; H = $b.B }
}
function Click($x, $y) {
  [void][Win]::SetForegroundWindow((Window)); $a = Area
  [void][Win]::SetCursorPos($a.X + $x, $a.Y + $y); Start-Sleep -Milliseconds 300
  [Win]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 80; [Win]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 300
}
# Real key presses with scan codes, because Remote Desktop ignores others.
function Press($k, $up) {
  $far = if ($k -ge 0x21 -and $k -le 0x2E) { 1 } else { 0 }
  [Win]::keybd_event($k, [Win]::MapVirtualKey($k, 0), $up + $far, [UIntPtr]::Zero); Start-Sleep -Milliseconds 40
}
function Key([byte[]]$keys) {
  foreach ($k in $keys) { Press $k 0 }
  [array]::Reverse($keys)
  foreach ($k in $keys) { Press $k 2 }
}
function TypeText($text) { foreach ($c in $text.ToCharArray()) { Key @([byte]([Win]::VkKeyScan($c) -band 0xff)) } }
function ScreenColor($x, $y) {
  $a = Area; $img = New-Object System.Drawing.Bitmap 1, 1
  $g = [System.Drawing.Graphics]::FromImage($img)
  $g.CopyFromScreen($a.X + $x, $a.Y + $y, 0, 0, $img.Size); $c = $img.GetPixel(0, 0); $g.Dispose(); $img.Dispose()
  $c
}
# The lock screen's color, give or take what Remote Desktop does to it.
function Covered {
  $a = Area
  foreach ($p in @(@(20, 20), @(($a.W - 20), 20), @(20, ($a.H - 20)), @(($a.W - 20), ($a.H - 12)))) {
    $c = ScreenColor $p[0] $p[1]
    if ([Math]::Abs($c.R - 15) + [Math]::Abs($c.G - 26) + [Math]::Abs($c.B - 46) -gt 24) { return $false }
  }
  $true
}
function Lock($id) { Tell @{ control = @{ lock = @{ id = "$id"; by = 'Terry Teacher'; message = $null; seconds = 600 } } } }
function Unlock { Tell @{ control = @{ lock = $null } } }
# Runs something on the student's own screen, as the student. A new task each time,
# because Windows doesn't start one again while it still runs.
$tasks = 0
function AsStudent($command) {
  $script:tasks++
  schtasks /create /f /tn "student$tasks" /tr $command /sc once /st 00:00 /ru student /it | Out-Null
  schtasks /run /tn "student$tasks" | Out-Null
}
function Theirs($name) { @(Get-Process -IncludeUserName -Name ($name -replace '\.exe$') -ErrorAction SilentlyContinue | Where-Object UserName -like '*\student').Count }

# ---- Getting ready ----
New-Item -ItemType Directory -Force $Pictures | Out-Null
$password = 'Aa1!' + [guid]::NewGuid().ToString('N').Substring(0, 16)
New-LocalUser student -Password (ConvertTo-SecureString $password -AsPlainText -Force) -PasswordNeverExpires | Out-Null
Add-LocalGroupMember Users student; Add-LocalGroupMember 'Remote Desktop Users' student
foreach ($v in @(
    @('HKLM:\SYSTEM\CurrentControlSet\Control\Terminal Server', 'fDenyTSConnections', 0),
    @('HKLM:\SYSTEM\CurrentControlSet\Control\Terminal Server\WinStations\RDP-Tcp', 'UserAuthentication', 0),
    @('HKLM:\SOFTWARE\Policies\Microsoft\Windows\OOBE', 'DisablePrivacyExperience', 1),
    @('HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System', 'EnableFirstLogonAnimation', 0),
    @('HKCU:\Software\Microsoft\Terminal Server Client', 'AuthenticationLevelOverride', 0))) {
  if (-not (Test-Path $v[0])) { New-Item -Force $v[0] | Out-Null }
  Set-ItemProperty $v[0] $v[1] $v[2] -Type DWord
}
Set-Service TermService -StartupType Manual; Start-Service TermService
query session | Write-Host
$server = Start-Process "$Build\testserver.exe" -ArgumentList ('k' * 32), $Pictures -PassThru -WindowStyle Hidden
Start-Sleep 2

$installer = (Get-ChildItem "$Build\ClassGuard_Windows_App_*.exe").FullName
$p = Start-Process $installer -ArgumentList '/quiet' -PassThru -Wait
if ($p.ExitCode) { Write-Host "the installer ended with $($p.ExitCode)"; exit 1 }
WaitFor 30 'the installer starts the service, and the PC checks in' { (State).check_in.system -eq 'windows' }

cmdkey /generic:TERMSRV/127.0.0.2 /user:student /pass:$password | Out-Null
Start-Process mstsc -ArgumentList '/v:127.0.0.2', '/w:1000', '/h:700'
Start-Sleep 15; Picture signing-in
WaitFor 150 'a student signs in, and the PC says who' { $c = (State).check_in; $c.console_user -eq 'student' -and -not $c.administrator -and -not $c.problem }
WaitFor 120 'the student has a desktop' { (Theirs 'explorer.exe') -ge 1 }
Start-Sleep 10
[void][Win]::ShowWindow((Window), 1); [void][Win]::MoveWindow((Window), 0, 0, 1016, 739, $true); Start-Sleep 2

# A message of GitHub's Windows about its paging file, which covers the apps.
Get-Process SystemPropertiesPerformance -ErrorAction SilentlyContinue | Stop-Process -Force

# ---- The tests ----
AsStudent 'notepad.exe'
WaitFor 30 'an app opens' { (Theirs 'notepad.exe') -ge 1 }
Start-Sleep 3; Picture desktop

Lock 1
WaitFor 10 'a lock covers the screen' { Covered }
Picture lock
# Alt+Home, Alt+Page Up and Alt+Insert are the Start menu, Alt+Tab and Alt+Esc in Remote Desktop.
Click 300 300; TypeText 'sneaky'; Key @(0x12, 0x24); Key @(0x12, 0x21); Key @(0x12, 0x2D); Key @(0x11, 0x57); Key @(0x1B); Start-Sleep 2
WaitFor 2 'it stays, whatever keys are pressed' { Covered }
New-Item -ItemType Directory -Force C:\try | Out-Null; icacls C:\try /grant 'Everyone:(OI)(CI)M' | Out-Null
Set-Content C:\try\try.cmd "@echo off`r`n(taskkill /f /im classguard.exe & sc stop ClassGuard & net stop ClassGuard & type C:\ProgramData\ClassGuard\config.json) > C:\try\try.txt 2>&1`r`necho finished > C:\try\done.txt"
AsStudent 'C:\try\try.cmd'
WaitFor 20 'a student tries to stop it' { Test-Path C:\try\done.txt }
Get-Content C:\try\try.txt | Write-Host
WaitFor 2 'the student can not stop it, and can not read the key' {
  (Covered) -and (Get-Service ClassGuard).Status -eq 'Running' -and -not (Select-String -Quiet kkkk C:\try\try.txt) -and (Get-Item C:\try\try.txt).Length -gt 50 }
Tell @{ wanted = @{ send_screen = 'full'; send_apps = $true } }
WaitFor 10 'the picture for Live View and the open apps arrive' { $s = State; $s.pictures -ge 1 -and $s.apps.id -contains 'notepad.exe' }
Unlock
WaitFor 10 'the teacher unlocks it' { -not (Covered) }
Start-Sleep 1; Picture unlocked
if ((Theirs 'notepad.exe') -lt 1) { Write-Host 'FAILED: a key reached the app behind the lock'; exit 1 }

Lock 2
WaitFor 10 'it is locked again' { Covered }
$a = Area
Click ($a.W / 2) ($a.H / 2 + 149); Picture lock-code
TypeText 'wrong1234'; Key @(0x0D)
WaitFor 10 'a wrong code is reported' { $o = @((State).overrides); $o.Count -eq 1 -and -not $o[0].ok }
Start-Sleep 1; Picture lock-wrong-code
TypeText 'abc-def-gh2'; Key @(0x0D)
WaitFor 10 'the right code unlocks it' { -not (Covered) }
WaitFor 10 'and is reported with proof of whose it was' { $o = @((State).overrides); $o.Count -eq 2 -and $o[1].ok -and $o[1].proof.Length -eq 64 }

Tell @{ control = @{ lock = $null; blocked_apps = @(@{ id = 'notepad.exe'; name = 'Notepad'; seconds = 600 }) } }
Start-Sleep 1; Picture blocked-app
WaitFor 30 'a blocked app closes' { (Theirs 'notepad.exe') -eq 0 }
AsStudent 'notepad.exe'; Start-Sleep 4
WaitFor 5 'and closes at once when it is opened again' { (Theirs 'notepad.exe') -eq 0 }
Tell @{ control = @{ blocked_apps = @() } }; Start-Sleep 2

# What a lockdown test turns on, besides the lock in Chrome.
AsStudent 'cmd /c start msedge --no-first-run about:blank'
WaitFor 40 'another browser opens' { (Theirs 'msedge.exe') -ge 1 }
Start-Sleep 3
Tell @{ control = @{ chrome_only = $true } }
WaitFor 40 'it closes when only Chrome is allowed' { (Theirs 'msedge.exe') -eq 0 }
AsStudent 'cmd /c start chrome --no-first-run about:blank'; Start-Sleep 8
WaitFor 2 'Chrome stays open' { (Theirs 'chrome.exe') -ge 1 }
Tell @{ control = @{ chrome_only = $false } }

# A lockdown test closes everything else. Paint has an unsaved drawing, so it asks.
AsStudent 'notepad.exe'; AsStudent 'calc.exe'; AsStudent 'explorer.exe C:\try'; Start-Sleep 4; AsStudent 'mspaint.exe'; Start-Sleep 6
WaitFor 20 'apps open before the test' { (Theirs 'notepad.exe') -ge 1 -and (Theirs 'mspaint.exe') -ge 1 }
Click 400 300; Start-Sleep 1; Picture before-test
$calculator = Get-Process -IncludeUserName | Where-Object { $_.UserName -like '*\student' -and $_.ProcessName -match '^(calc|win32calc|CalculatorApp)$' } | Select-Object -First 1
Write-Host "calculator: $($calculator.ProcessName)"
Tell @{ control = @{ test = @{ id = 't1'; seconds = 600; allowed_apps = @('calc.exe', 'win32calc.exe', 'calculatorapp.exe') } } }
Start-Sleep 3; Picture test-warning
WaitFor 1 'the student gets time to save' { (Theirs 'notepad.exe') -ge 1 }
WaitFor 25 'then other apps close' { (Theirs 'notepad.exe') -eq 0 }
Start-Sleep 2; Picture test-asking
Start-Sleep 16; Picture during-test
WaitFor 2 'unsaved work stays open, out of sight' { (Theirs 'mspaint.exe') -ge 1 }
AsStudent 'notepad.exe'; Start-Sleep 5
WaitFor 5 'a new app closes at once' { (Theirs 'notepad.exe') -eq 0 }
WaitFor 2 'Chrome stays open' { (Theirs 'chrome.exe') -ge 1 }
if ($calculator) { WaitFor 2 'the calculator stays open' { (Theirs $calculator.ProcessName) -ge 1 } }
Tell @{ control = @{ test = $null } }; Start-Sleep 2
AsStudent 'notepad.exe'; Start-Sleep 5
WaitFor 10 'apps open again after the test' { (Theirs 'notepad.exe') -ge 1 }
Get-Process mspaint, notepad, calc, win32calc, CalculatorApp -ErrorAction SilentlyContinue | Stop-Process -Force
Get-Process chrome -ErrorAction SilentlyContinue | Stop-Process -Force

Set-Content C:\try\typed.txt ''
AsStudent 'notepad.exe C:\try\typed.txt'; Start-Sleep 4
WaitFor 2 'it opens again when the block is over' { (Theirs 'notepad.exe') -ge 1 }
Get-CimInstance Win32_Process -Filter "name='classguard.exe'" | Where-Object CommandLine -match 'agent' | ForEach-Object { Stop-Process -Force $_.ProcessId }
Lock 3
WaitFor 15 'the part on the screen comes back after a crash, and locks' { Covered }
Unlock; WaitFor 10 'and unlocks' { -not (Covered) }
Start-Sleep 2; Click 300 300; TypeText 'hello'; Key @(0x11, 0x53); Start-Sleep 1; Picture after-unlocking
WaitFor 5 'the mouse and the keyboard reach the app again' { (Get-Content -Raw C:\try\typed.txt) -match 'hello' }
WaitFor 130 'app use arrives' { @((State).app_use.entries | Where-Object { $_.id -eq 'notepad.exe' -and $_.seconds -gt 0 }).Count -gt 0 }

$release = Get-Content "$Build\newer\release.json" | ConvertFrom-Json
$file = $release.files.'windows-amd64'
function Offer($request, $path) {
  Tell @{ offer = @{ version = $release.version; request = $request; sha256 = $file.sha256; signature = $file.signature }; files = @{ 'windows-amd64' = $path } } }
Offer one "$env:SystemRoot\System32\cmd.exe"
WaitFor 150 'a changed update is refused' { $c = (State).check_in; $c.update_error -and $c.app_version -ne $release.version }
Offer two "$Build\newer\classguard.exe"
WaitFor 200 'a signed update installs itself' { $c = (State).check_in; $c.app_version -eq $release.version -and -not $c.update_error }
Lock 4
WaitFor 15 'the new version locks the screen' { Covered }
Unlock; WaitFor 10 'and unlocks it' { -not (Covered) }

$p = Start-Process "$env:ProgramFiles\ClassGuard\classguard.exe" -ArgumentList 'uninstall', '/quiet' -PassThru -Wait
WaitFor 10 'it uninstalls, and leaves nothing behind' {
  -not $p.ExitCode -and -not (Get-Service ClassGuard -ErrorAction SilentlyContinue) -and -not (Test-Path "$env:ProgramData\ClassGuard") -and -not (Test-Path "$env:ProgramFiles\ClassGuard") }
Write-Host "All $passed checks passed."
Stop-Process $server.Id
