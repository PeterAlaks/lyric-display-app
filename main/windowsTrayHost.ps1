param(
  [Parameter(Mandatory = $true)]
  [int] $ParentPid,

  [Parameter(Mandatory = $true)]
  [string] $ExePath,

  [string] $Tooltip = 'LyricDisplay Dock Mode',
  [string] $Mode = 'dock'
)

# LyricDisplay starts this helper and reads its standard output. Commands never go through the
# backend, so the tray can still quit or reopen LyricDisplay when the backend has stopped.
$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

function Send-TrayCommand {
  param([Parameter(Mandatory = $true)][string] $Command)

  try {
    [Console]::Out.WriteLine("LYRICDISPLAY_TRAY:$Command")
    [Console]::Out.Flush()
  } catch {
    Close-TrayHost
  }
}

function Close-TrayHost {
  try {
    if ($script:notifyIcon) {
      $script:notifyIcon.Visible = $false
      $script:notifyIcon.Dispose()
    }
  } catch {
  }

  [System.Windows.Forms.Application]::Exit()
}

$context = New-Object System.Windows.Forms.ApplicationContext
$script:notifyIcon = New-Object System.Windows.Forms.NotifyIcon

try {
  $script:notifyIcon.Icon = [System.Drawing.Icon]::ExtractAssociatedIcon($ExePath)
} catch {
  $script:notifyIcon.Icon = [System.Drawing.SystemIcons]::Application
}

$script:notifyIcon.Text = if ($Tooltip.Length -gt 63) { $Tooltip.Substring(0, 63) } else { $Tooltip }
$script:notifyIcon.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$openItem = New-Object System.Windows.Forms.ToolStripMenuItem
$openItem.Text = if ($Mode -eq 'dock') { 'Open LyricDisplay Desktop' } else { 'Open LyricDisplay' }
$quitItem = New-Object System.Windows.Forms.ToolStripMenuItem
$quitItem.Text = if ($Mode -eq 'dock') { 'Quit LyricDisplay Dock Mode' } else { 'Quit LyricDisplay' }

$openItem.add_Click({ Send-TrayCommand -Command 'open' })
$quitItem.add_Click({ Send-TrayCommand -Command 'quit' })

[void] $menu.Items.Add($openItem)
[void] $menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
[void] $menu.Items.Add($quitItem)

$script:notifyIcon.ContextMenuStrip = $menu

$showContextMenu = {
  try {
    $method = [System.Windows.Forms.NotifyIcon].GetMethod(
      'ShowContextMenu',
      [System.Reflection.BindingFlags] 'Instance, NonPublic'
    )
    if ($method) {
      $method.Invoke($script:notifyIcon, $null) | Out-Null
    }
  } catch {
  }
}

$script:notifyIcon.add_MouseUp({
  param($sender, $eventArgs)
  if ($eventArgs.Button -eq [System.Windows.Forms.MouseButtons]::Left) {
    & $showContextMenu
  }
})

# Leaving Dock Mode restarts LyricDisplay and interrupts the displays, so there it takes the menu.
if ($Mode -ne 'dock') {
  $script:notifyIcon.add_DoubleClick({ Send-TrayCommand -Command 'open' })
}

# LyricDisplay closes standard input to stop this helper; Windows closes it if LyricDisplay dies.
$inputReader = New-Object System.IO.StreamReader([Console]::OpenStandardInput())
$script:inputClosed = $inputReader.ReadLineAsync()

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 250
$script:ticks = 0
$timer.add_Tick({
  try {
    $script:ticks += 1
    if ($script:inputClosed.IsCompleted) {
      Close-TrayHost
    } elseif ($script:ticks % 8 -eq 0 -and -not (Get-Process -Id $ParentPid -ErrorAction SilentlyContinue)) {
      Close-TrayHost
    }
  } catch {
    Close-TrayHost
  }
})
$timer.Start()

Send-TrayCommand -Command 'ready'
[System.Windows.Forms.Application]::EnableVisualStyles()
[System.Windows.Forms.Application]::Run($context)
