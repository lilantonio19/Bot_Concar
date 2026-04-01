# Script de diagnóstico para encontrar la ventana del botón "Validación"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @"
  using System;
  using System.Runtime.InteropServices;
  using System.Text;
  public class Win32 {
    [DllImport("user32.dll")]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  }
  public struct RECT {
    public int Left;
    public int Top;
    public int Right;
    public int Bottom;
  }
"@

Write-Host "========================================"
Write-Host "DIAGNOSTICO DE VENTANAS"
Write-Host "========================================"
Write-Host ""

# Buscar procesos CONCAR
$procesos = Get-Process | Where-Object { 
  $_.ProcessName -like '*concar*' -or $_.ProcessName -like '*ctmenuw*' -or $_.ProcessName -like '*ctmenu*'
}

Write-Host "Procesos encontrados: $($procesos.Count)"
Write-Host ""

foreach ($proc in $procesos) {
  Write-Host "Proceso: $($proc.ProcessName) (PID: $($proc.Id))"
  Write-Host "  MainWindowHandle: $($proc.MainWindowHandle)"
  Write-Host "  MainWindowTitle: '$($proc.MainWindowTitle)'"
  Write-Host "  Visible: $($proc.MainWindowTitle -ne '')"
  Write-Host ""
  
  if ($proc.MainWindowHandle -ne 0) {
    $hwnd = [IntPtr]$proc.MainWindowHandle
    $sb = New-Object System.Text.StringBuilder 256
    [Win32]::GetWindowText($hwnd, $sb, 256)
    $titulo = $sb.ToString()
    Write-Host "  Título obtenido por API: '$titulo'"
    
    $rect = New-Object RECT
    $gotRect = [Win32]::GetWindowRect($hwnd, [ref]$rect)
    if ($gotRect) {
      $width = $rect.Right - $rect.Left
      $height = $rect.Bottom - $rect.Top
      Write-Host "  Dimensiones: ${width}x${height}"
      Write-Host "  Posición: ($($rect.Left), $($rect.Top))"
    }
    Write-Host ""
  }
}

# Ventana activa actual
$hwndActiva = [Win32]::GetForegroundWindow()
if ($hwndActiva -ne [IntPtr]::Zero) {
  $sb = New-Object System.Text.StringBuilder 256
  [Win32]::GetWindowText($hwndActiva, $sb, 256)
  $tituloActiva = $sb.ToString()
  Write-Host "Ventana activa actual:"
  Write-Host "  Handle: $hwndActiva"
  Write-Host "  Título: '$tituloActiva'"
  Write-Host ""
}

Write-Host "========================================"
Write-Host "Presiona cualquier tecla para continuar..."
$null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")

