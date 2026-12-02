# Opens a minimized window behind the other windows, or minimizes windows again, without activating anything.
# -Show HWND: restores the window with SW_SHOWNOACTIVATE and keeps it at the bottom of the window stack.
# -Hide HWND,HWND: minimizes each with SW_SHOWMINNOACTIVE, except a window that is gone, already minimized, or in front
# (the user took it up meanwhile). Prints one line of JSON.
param([string]$Show = '', [string]$Hide = '')
Add-Type -Namespace Slipwing -Name Behind -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool ShowWindowAsync(System.IntPtr h, int cmd);
[DllImport("user32.dll")] public static extern bool SetWindowPos(System.IntPtr h, System.IntPtr after, int x, int y, int cx, int cy, uint flags);
[DllImport("user32.dll")] public static extern bool IsIconic(System.IntPtr h);
[DllImport("user32.dll")] public static extern bool IsWindow(System.IntPtr h);
[DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();
'@
$api = [Slipwing.Behind]
$front = $api::GetForegroundWindow()

function Wait-Iconic([IntPtr]$h, [bool]$want) {
  for ($i = 0; $i -lt 40 -and $api::IsIconic($h) -ne $want; $i++) { Start-Sleep -Milliseconds 50 }
  return $api::IsIconic($h) -eq $want
}

if ($Show) {
  $h = [IntPtr][long]$Show
  if (-not $api::IsWindow($h)) { $state = 'gone' }
  elseif (-not $api::IsIconic($h)) { $state = 'open' }
  else {
    [void]$api::ShowWindowAsync($h, 4)
    $state = if (Wait-Iconic $h $false) { 'restored' } else { 'still_minimized' }
    # HWND_BOTTOM with SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE, in case the app raised itself when restored.
    [void]$api::SetWindowPos($h, [IntPtr]1, 0, 0, 0, 0, 0x13)
  }
  @{ state = $state; foreground_kept = ($api::GetForegroundWindow() -eq $front) } | ConvertTo-Json -Compress
  exit 0
}

$results = @()
foreach ($item in ($Hide -split ',' | Where-Object { $_ })) {
  $h = [IntPtr][long]$item
  if (-not $api::IsWindow($h)) { $state = 'gone' }
  elseif ($api::IsIconic($h)) { $state = 'minimized' }
  elseif ($h -eq $front) { $state = 'in_front' }
  else {
    [void]$api::ShowWindowAsync($h, 7)
    $state = if (Wait-Iconic $h $true) { 'minimized' } else { 'still_open' }
  }
  $results += @{ hwnd = $item; state = $state }
}
@{ windows = $results; foreground_kept = ($api::GetForegroundWindow() -eq $front) } | ConvertTo-Json -Compress -Depth 3
