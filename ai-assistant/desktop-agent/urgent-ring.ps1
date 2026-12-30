param(
  [string]$Sender = "Contact",
  [string]$Message = "Urgent message received"
)

$ErrorActionPreference = 'SilentlyContinue'

# Play an unmistakable 3-burst urgent ringtone on Windows speakers
$notes = @(
  @(880, 140), @(1175, 140), @(1397, 200),
  @(880, 140), @(1175, 140), @(1397, 240)
)
foreach ($n in $notes) {
  [Console]::Beep($n[0], $n[1])
  Start-Sleep -Milliseconds 40
}

# Show a non-blocking Windows balloon/toast notification if Forms is available
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$ni = New-Object System.Windows.Forms.NotifyIcon
$ni.Icon = [System.Drawing.SystemIcons]::Warning
$ni.BalloonTipIcon = [System.Windows.Forms.ToolTipIcon]::Warning
$ni.BalloonTipTitle = "JARVIS URGENT WHATSAPP: $Sender"
$ni.BalloonTipText = $Message.Substring(0, [Math]::Min(180, $Message.Length))
$ni.Visible = $true
$ni.ShowBalloonTip(7000)
Start-Sleep -Seconds 3
$ni.Dispose()
