param(
  [Parameter(Mandatory=$true)][string]$RecipientB64,
  [Parameter(Mandatory=$true)][string]$MessageB64,
  [string]$AutoSend = "true",
  [string]$Phone = ""
)

$ErrorActionPreference = "Stop"
$rec = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($RecipientB64))
$msg = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($MessageB64))
$doSend = ($AutoSend -eq "true")

Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;

public class WaWin32 {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

  public static IntPtr FindWhatsAppWindow() {
    IntPtr found = IntPtr.Zero;
    EnumWindows((hWnd, lParam) => {
      StringBuilder sb = new StringBuilder(256);
      GetWindowText(hWnd, sb, 256);
      string title = sb.ToString();
      if (!string.IsNullOrEmpty(title) && title.Equals("WhatsApp", StringComparison.OrdinalIgnoreCase)) {
        found = hWnd;
        return false;
      }
      if (!string.IsNullOrEmpty(title) && title.IndexOf("WhatsApp", StringComparison.OrdinalIgnoreCase) >= 0 && IsWindowVisible(hWnd)) {
        if (title.IndexOf("Chrome", StringComparison.OrdinalIgnoreCase) < 0 &&
            title.IndexOf("Edge", StringComparison.OrdinalIgnoreCase) < 0 &&
            title.IndexOf("Visual Studio", StringComparison.OrdinalIgnoreCase) < 0 &&
            title.IndexOf("AURA", StringComparison.OrdinalIgnoreCase) < 0 &&
            title.IndexOf("JARVIS", StringComparison.OrdinalIgnoreCase) < 0) {
          found = hWnd;
          return false;
        }
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }

  public static bool ForceFocus(IntPtr hWnd) {
    if (hWnd == IntPtr.Zero) return false;
    // Alt key press trick allows SetForegroundWindow to succeed on Windows 10/11
    keybd_event(0x12, 0, 0, UIntPtr.Zero);
    keybd_event(0x12, 0, 2, UIntPtr.Zero);
    ShowWindow(hWnd, 9); // SW_RESTORE
    return SetForegroundWindow(hWnd);
  }
}
"@

$ws = New-Object -ComObject WScript.Shell
$hwnd = [WaWin32]::FindWhatsAppWindow()

if ($Phone -ne "") {
  $encoded = [System.Uri]::EscapeDataString($msg)
  Start-Process "whatsapp://send?phone=$Phone&text=$encoded"
  $hwnd = [IntPtr]::Zero
} elseif ($hwnd -eq [IntPtr]::Zero) {
  # Wake minimized/tray WhatsApp.Root via protocol first, then AppsFolder
  Start-Process "whatsapp:"
  Start-Sleep -Milliseconds 1000
  $hwnd = [WaWin32]::FindWhatsAppWindow()
  if ($hwnd -eq [IntPtr]::Zero) {
    Start-Process "explorer.exe" -ArgumentList "shell:AppsFolder\5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App"
    Start-Sleep -Milliseconds 1000
  }
} else {
  [void][WaWin32]::ForceFocus($hwnd)
}

# Wait until WhatsApp window exists and force it to foreground (up to ~9 seconds)
if ($hwnd -eq [IntPtr]::Zero) {
  for ($i = 0; $i -lt 22; $i++) {
    Start-Sleep -Milliseconds 400
    $hwnd = [WaWin32]::FindWhatsAppWindow()
    if ($hwnd -ne [IntPtr]::Zero) {
      [void][WaWin32]::ForceFocus($hwnd)
      break
    }
  }
}

# If Windows 11 WhatsApp.Root is stuck as a headless background stub (0 windows), restart it cleanly
if ($hwnd -eq [IntPtr]::Zero) {
  $stuck = Get-Process -Name "WhatsApp*" -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -eq 0 }
  if ($stuck) {
    $stuck | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 600
    if ($Phone -ne "") {
      $encoded = [System.Uri]::EscapeDataString($msg)
      Start-Process "whatsapp://send?phone=$Phone&text=$encoded"
    } else {
      Start-Process "explorer.exe" -ArgumentList "shell:AppsFolder\5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App"
    }
    for ($i = 0; $i -lt 20; $i++) {
      Start-Sleep -Milliseconds 400
      $hwnd = [WaWin32]::FindWhatsAppWindow()
      if ($hwnd -ne [IntPtr]::Zero) {
        [void][WaWin32]::ForceFocus($hwnd)
        break
      }
    }
  }
}

if ($hwnd -eq [IntPtr]::Zero) {
  # Fallback to WScript AppActivate by process id
  $proc = Get-Process | Where-Object { $_.ProcessName -like "WhatsApp*" } | Select-Object -First 1
  if ($proc) {
    [void]$ws.AppActivate($proc.Id)
  }
}

Start-Sleep -Milliseconds 1200

if ($Phone -ne "") {
  # Deep link natively opens exact chat with the message ALREADY typed!
  # Give WhatsApp Desktop time to load the chat & populate the input box, then focus & press Enter.
  Start-Sleep -Milliseconds 1800
  $hwnd = [WaWin32]::FindWhatsAppWindow()
  if ($hwnd -eq [IntPtr]::Zero) {
    throw "WhatsApp Desktop window could not be focused after opening phone link."
  }
  [void][WaWin32]::ForceFocus($hwnd)
  Start-Sleep -Milliseconds 500
  if ($doSend) {
    $ws.SendKeys("{ENTER}")
    Start-Sleep -Milliseconds 250
  }
  Write-Output "OK:phone_deeplink:$Phone"
  exit 0
}

# Contact name flow (clipboard paste preserves Hindi/Hinglish/emoji 100%)
$hwnd = [WaWin32]::FindWhatsAppWindow()
if ($hwnd -eq [IntPtr]::Zero) {
  throw "WhatsApp Desktop window not found or minimized to tray. Open WhatsApp once and retry."
}
[void][WaWin32]::ForceFocus($hwnd)
Start-Sleep -Milliseconds 500

Set-Clipboard -Value $rec
$ws.SendKeys("^f")
Start-Sleep -Milliseconds 650
$ws.SendKeys("^a{BACKSPACE}")
Start-Sleep -Milliseconds 250
$ws.SendKeys("^v")
Start-Sleep -Milliseconds 1800
$ws.SendKeys("{DOWN}")
Start-Sleep -Milliseconds 400
$ws.SendKeys("{ENTER}")
Start-Sleep -Milliseconds 1100

Set-Clipboard -Value $msg
$ws.SendKeys("^v")
Start-Sleep -Milliseconds 450
if ($doSend) {
  $ws.SendKeys("{ENTER}")
}

Write-Output "OK:desktop_app:$rec"
