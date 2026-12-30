$ErrorActionPreference = 'SilentlyContinue'
function Register-Owner($name, $location, $source, $publisher) {
    if (!$name -or !$location) { return }
    $p = [Environment]::ExpandEnvironmentVariables($location.Trim('"'))
    if ($p -match '^(.*?\.exe)(?:"|\s|$)') { $p = $Matches[1] }
    if ($p -match '^[a-z]:\\') {
        [Console]::WriteLine((@($name,$p,$source,$publisher) -join "`t"))
    }
}
foreach ($key in 'HKLM:\Software','HKLM:\Software\WOW6432Node','HKCU:\Software','HKCU:\Software\WOW6432Node') {
    $base = "$key\Microsoft\Windows\CurrentVersion"
    Get-ItemProperty "$base\Uninstall\*" | ForEach-Object {
        Register-Owner $_.DisplayName $_.InstallLocation 'Uninstall' $_.Publisher
        Register-Owner $_.DisplayName $_.DisplayIcon 'Icon' $_.Publisher
    }
    Get-ChildItem "$base\App Paths" | ForEach-Object { Register-Owner $_.PSChildName $_.GetValue('') 'App Paths' }
    $run = Get-Item "$base\Run"
    if ($run) { foreach ($k in $run.GetValueNames()) { Register-Owner $k $run.GetValue($k) 'Run' } }
}
Get-Process | ForEach-Object { Register-Owner $_.Name $_.Path 'Process' $_.Company }
Get-CimInstance Win32_Service | ForEach-Object { Register-Owner $_.DisplayName $_.PathName 'Service' }
Get-AppxPackage | ForEach-Object {
    Register-Owner $_.Name $_.InstallLocation 'AppX' $_.Publisher
    Register-Owner $_.Name "$env:LOCALAPPDATA\Packages\$($_.PackageFamilyName)" 'AppX' $_.Publisher
}
Get-ScheduledTask | ForEach-Object {
    $task = $_
    foreach ($a in $task.Actions) { Register-Owner $task.TaskName $a.Execute 'Task' }
}
