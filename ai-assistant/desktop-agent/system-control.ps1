param(
  [Parameter(Mandatory = $true)][string]$Action,
  [int]$Value = -1
)

$ErrorActionPreference = 'Stop'

function Emit-Json($obj) {
  Write-Output ($obj | ConvertTo-Json -Compress)
}

function Load-AudioHelper {
  if ('AuraAudioCtl' -as [type]) { return }
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class AuraAudioCtl {
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
  private class DeviceEnumerator { }

  [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IDevEnum {
    int UnusedEnum(int flow, int mask, out IntPtr col);
    [PreserveSig] int GetDefaultEndpoint(int flow, int role, out IDevice dev);
  }

  [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IDevice {
    [PreserveSig] int OpenInterface(ref Guid iid, int ctx, IntPtr arg, [MarshalAs(UnmanagedType.IUnknown)] out object obj);
  }

  [Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IVolume {
    int _s3(); int _s4(); int _s5();
    [PreserveSig] int SetDb(float db, ref Guid ctx);
    [PreserveSig] int SetScalar(float level, ref Guid ctx);
    [PreserveSig] int GetDb(out float db);
    [PreserveSig] int GetScalar(out float level);
    int _s10(); int _s11(); int _s12(); int _s13();
    [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool muted, ref Guid ctx);
    [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool muted);
  }

  [DllImport("user32.dll")]
  public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);

  private static IVolume Endpoint() {
    var enumerator = (IDevEnum)(new DeviceEnumerator());
    IDevice dev;
    int hr = enumerator.GetDefaultEndpoint(0, 1, out dev);
    if (hr != 0 || dev == null) Marshal.ThrowExceptionForHR(hr != 0 ? hr : unchecked((int)0x80004005));
    Guid iid = typeof(IVolume).GUID;
    object iface;
    hr = dev.OpenInterface(ref iid, 23, IntPtr.Zero, out iface);
    if (hr != 0 || iface == null) Marshal.ThrowExceptionForHR(hr != 0 ? hr : unchecked((int)0x80004005));
    return (IVolume)iface;
  }

  public static int ReadPercent() {
    float v;
    int hr = Endpoint().GetScalar(out v);
    if (hr != 0) Marshal.ThrowExceptionForHR(hr);
    return (int)Math.Round(v * 100.0);
  }

  public static int WritePercent(int pct) {
    int clamped = Math.Max(0, Math.Min(100, pct));
    var ep = Endpoint();
    Guid g = Guid.Empty;
    int hr = ep.SetScalar(clamped / 100.0f, ref g);
    if (hr != 0) Marshal.ThrowExceptionForHR(hr);
    return clamped;
  }

  public static bool ReadMute() {
    bool m;
    int hr = Endpoint().GetMute(out m);
    if (hr != 0) Marshal.ThrowExceptionForHR(hr);
    return m;
  }

  public static bool WriteMute(bool mute) {
    Guid g = Guid.Empty;
    int hr = Endpoint().SetMute(mute, ref g);
    if (hr != 0) Marshal.ThrowExceptionForHR(hr);
    return mute;
  }

  public static void TapKey(byte vk) {
    keybd_event(vk, 0, 0, UIntPtr.Zero);
    keybd_event(vk, 0, 2, UIntPtr.Zero);
  }
}
'@
}

function Set-ScreenBrightness([int]$targetPct) {
  $clamped = [Math]::Max(5, [Math]::Min(100, $targetPct))
  $methods = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods -ErrorAction Stop | Select-Object -First 1
  if ($null -eq $methods) { throw 'No controllable laptop display brightness interface found.' }
  Invoke-CimMethod -InputObject $methods -MethodName WmiSetBrightness -Arguments @{ Timeout = [uint32]1; Brightness = [byte]$clamped } -ErrorAction Stop | Out-Null
  return $clamped
}

function Get-ScreenBrightness {
  $cur = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness -ErrorAction Stop | Select-Object -First 1
  if ($null -eq $cur) { throw 'Could not read current screen brightness.' }
  return [int]$cur.CurrentBrightness
}

switch ($Action) {
  'volume_up' {
    Load-AudioHelper
    $cur = [AuraAudioCtl]::ReadPercent()
    $step = if ($Value -gt 0 -and $Value -le 50) { $Value } else { 10 }
    [void][AuraAudioCtl]::WriteMute($false)
    $next = [AuraAudioCtl]::WritePercent($cur + $step)
    Emit-Json @{ ok = $true; action = $Action; level = $next; muted = $false; message = "Volume: $next%" }
  }
  'volume_down' {
    Load-AudioHelper
    $cur = [AuraAudioCtl]::ReadPercent()
    $step = if ($Value -gt 0 -and $Value -le 50) { $Value } else { 10 }
    $next = [AuraAudioCtl]::WritePercent($cur - $step)
    Emit-Json @{ ok = $true; action = $Action; level = $next; muted = ([AuraAudioCtl]::ReadMute()); message = "Volume: $next%" }
  }
  'volume_set' {
    Load-AudioHelper
    $target = if ($Value -ge 0) { $Value } else { 50 }
    if ($target -gt 0) { [void][AuraAudioCtl]::WriteMute($false) }
    $next = [AuraAudioCtl]::WritePercent($target)
    Emit-Json @{ ok = $true; action = $Action; level = $next; muted = ($target -eq 0); message = "Volume: $next%" }
  }
  'mute' {
    Load-AudioHelper
    $nextMute = -not [AuraAudioCtl]::ReadMute()
    [void][AuraAudioCtl]::WriteMute($nextMute)
    $lvl = [AuraAudioCtl]::ReadPercent()
    Emit-Json @{ ok = $true; action = $Action; level = $lvl; muted = $nextMute; message = $(if ($nextMute) { "Muted ($lvl%)" } else { "Unmuted ($lvl%)" }) }
  }
  'play_pause' {
    Load-AudioHelper
    [AuraAudioCtl]::TapKey(0xB3)
    Emit-Json @{ ok = $true; action = $Action; message = 'Play/Pause toggled' }
  }
  'brightness_up' {
    $cur = Get-ScreenBrightness
    $step = if ($Value -gt 0 -and $Value -le 50) { $Value } else { 10 }
    $next = Set-ScreenBrightness ($cur + $step)
    Emit-Json @{ ok = $true; action = $Action; level = $next; message = "Brightness: $next%" }
  }
  'brightness_down' {
    $cur = Get-ScreenBrightness
    $step = if ($Value -gt 0 -and $Value -le 50) { $Value } else { 10 }
    $next = Set-ScreenBrightness ($cur - $step)
    Emit-Json @{ ok = $true; action = $Action; level = $next; message = "Brightness: $next%" }
  }
  'brightness_set' {
    $target = if ($Value -ge 0) { $Value } else { 50 }
    $next = Set-ScreenBrightness $target
    Emit-Json @{ ok = $true; action = $Action; level = $next; message = "Brightness: $next%" }
  }
  'lock_screen' {
    Start-Process -FilePath 'rundll32.exe' -ArgumentList 'user32.dll,LockWorkStation'
    Emit-Json @{ ok = $true; action = $Action; message = 'Screen locked' }
  }
  'shutdown' {
    $delay = if ($Value -ge 5 -and $Value -le 300) { $Value } else { 15 }
    & shutdown.exe /s /t $delay /c "JARVIS shutdown scheduled ($delay s). Run 'shutdown /a' to cancel."
    if ($LASTEXITCODE -ne 0) { throw "shutdown.exe exited with code $LASTEXITCODE" }
    Emit-Json @{ ok = $true; action = $Action; delaySeconds = $delay; message = "Laptop shutdown scheduled in ${delay}s" }
  }
  'restart' {
    $delay = if ($Value -ge 5 -and $Value -le 300) { $Value } else { 15 }
    & shutdown.exe /r /t $delay /c "JARVIS restart scheduled ($delay s). Run 'shutdown /a' to cancel."
    if ($LASTEXITCODE -ne 0) { throw "shutdown.exe exited with code $LASTEXITCODE" }
    Emit-Json @{ ok = $true; action = $Action; delaySeconds = $delay; message = "Laptop restart scheduled in ${delay}s" }
  }
  'cancel_shutdown' {
    & shutdown.exe /a
    Emit-Json @{ ok = $true; action = $Action; message = 'Scheduled shutdown/restart cancelled' }
  }
  'sleep' {
    Start-Process -FilePath 'rundll32.exe' -ArgumentList 'powrprof.dll,SetSuspendState 0,1,0'
    Emit-Json @{ ok = $true; action = $Action; message = 'Laptop entering sleep mode' }
  }
  default {
    throw "Unsupported system control action: $Action"
  }
}
