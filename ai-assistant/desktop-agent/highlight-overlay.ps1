param(
  [int]$X = 400,
  [int]$Y = 300,
  [int]$W = 160,
  [int]$H = 44,
  [string]$Label = "Click here",
  [int]$DurationMs = 7000
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

Add-Type -TypeDefinition @'
using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public class JarvisGuideOverlay : Form {
  private readonly Rectangle _box;
  private readonly string _label;

  [DllImport("user32.dll")]
  private static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);
  [DllImport("user32.dll")]
  private static extern int GetWindowLong(IntPtr hWnd, int nIndex);

  public JarvisGuideOverlay(Rectangle screenBounds, Rectangle box, string label) {
    _box = box;
    _label = label;
    this.FormBorderStyle = FormBorderStyle.None;
    this.StartPosition = FormStartPosition.Manual;
    this.Bounds = screenBounds;
    this.TopMost = true;
    this.ShowInTaskbar = false;
    this.BackColor = Color.FromArgb(1, 1, 1);
    this.TransparencyKey = Color.FromArgb(1, 1, 1);
    this.DoubleBuffered = true;
  }

  protected override void OnShown(EventArgs e) {
    base.OnShown(e);
    int ex = GetWindowLong(this.Handle, -20);
    SetWindowLong(this.Handle, -20, ex | 0x80000 | 0x20 | 0x80);
  }

  protected override void OnPaint(PaintEventArgs e) {
    base.OnPaint(e);
    var g = e.Graphics;
    g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;

    using (var pen = new Pen(Color.FromArgb(34, 211, 238), 4f)) {
      g.DrawRectangle(pen, _box);
    }
    // Thick underline right below the target
    using (var uPen = new Pen(Color.FromArgb(250, 204, 21), 5f)) {
      g.DrawLine(uPen, _box.Left, _box.Bottom + 6, _box.Right, _box.Bottom + 6);
    }

    if (!string.IsNullOrWhiteSpace(_label)) {
      using (var font = new Font("Segoe UI", 11f, FontStyle.Bold))
      using (var bg = new SolidBrush(Color.FromArgb(15, 23, 42)))
      using (var fg = new SolidBrush(Color.FromArgb(34, 211, 238)))
      using (var border = new Pen(Color.FromArgb(34, 211, 238), 2f)) {
        var sz = g.MeasureString(_label, font);
        int lx = Math.Max(10, Math.min(this.Width - (int)sz.Width - 24, _box.Left));
        int ly = Math.Max(10, _box.Top - (int)sz.Height - 16);
        var pill = new Rectangle(lx, ly, (int)sz.Width + 18, (int)sz.Height + 8);
        g.FillRectangle(bg, pill);
        g.DrawRectangle(border, pill);
        g.DrawString(_label, font, fg, lx + 9, ly + 4);
      }
    }
  }
}
'@ -ReferencedAssemblies System.Windows.Forms,System.Drawing

$bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$box = New-Object System.Drawing.Rectangle($X, $Y, [Math]::Max(40, $W), [Math]::Max(24, $H))
$form = New-Object JarvisGuideOverlay($bounds, $box, $Label)

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = [Math]::Max(1500, $DurationMs)
$timer.Add_Tick({
  $timer.Stop()
  $form.Close()
})
$timer.Start()

[void][System.Windows.Forms.Application]::Run($form)
