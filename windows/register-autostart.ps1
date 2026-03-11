$TaskName = "OpenCodeTelegramBridgeAutostart"
$Distro = "Ubuntu"
$LinuxUser = "xenozy"
$Bootstrap = "/home/xenozy/project/opencode-telegram-bridge/scripts/bootstrap-services.sh"

$WslArgs = @(
  "-d", $Distro,
  "-u", $LinuxUser,
  "--",
  "bash",
  "-lc",
  "chmod +x $Bootstrap && $Bootstrap"
)

$Action = New-ScheduledTaskAction -Execute "wsl.exe" -Argument ($WslArgs -join ' ')
$Trigger = New-ScheduledTaskTrigger -AtLogOn
$Settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable

Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Settings $Settings -Force | Out-Null
Write-Output "Scheduled task '$TaskName' registered."
