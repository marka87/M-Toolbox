[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$osRaw = Get-CimInstance Win32_OperatingSystem
# Dates as ISO text: ConvertTo-Json in PowerShell 5.1 writes "/Date(...)/", which JavaScript cannot parse
$os = [PSCustomObject]@{
    Caption = $osRaw.Caption
    Version = $osRaw.Version
    BuildNumber = $osRaw.BuildNumber
    OSArchitecture = $osRaw.OSArchitecture
    LastBootUpTime = $osRaw.LastBootUpTime.ToString('o')
    InstallDate = $osRaw.InstallDate.ToString('o')
}
$act = Get-CimInstance SoftwareLicensingProduct -Filter "PartialProductKey IS NOT NULL" -ErrorAction SilentlyContinue | Where-Object { $_.Name -like "*Windows*" } | Select-Object -First 1 Name, LicenseStatus, Description
$cs = Get-CimInstance Win32_ComputerSystem | Select-Object Name, Domain, PartOfDomain
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1 Name, Manufacturer, NumberOfCores, NumberOfLogicalProcessors, MaxClockSpeed
$gpuReg = @{}
try {
    Get-ItemProperty -Path "HKLM:\SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}\000*" -ErrorAction SilentlyContinue | ForEach-Object {
        $desc = $_.DriverDesc
        $qwMem = $_.'HardwareInformation.qwMemorySize'
        if ($desc -and $qwMem) {
            $gpuReg[$desc] = [int64]$qwMem
        }
    }
} catch {}

$gpus = @(Get-CimInstance Win32_VideoController | ForEach-Object {
    $ram = $_.AdapterRAM
    if ($gpuReg.ContainsKey($_.Name) -and $gpuReg[$_.Name] -gt 0) {
        $ram = $gpuReg[$_.Name]
    }
    [PSCustomObject]@{
        Name = $_.Name
        DriverVersion = $_.DriverVersion
        AdapterRAM = $ram
        Status = $_.Status
    }
})
$memChips = @(Get-CimInstance Win32_PhysicalMemory | Select-Object Capacity, Speed, DeviceLocator, SMBIOSMemoryType, MemoryType, ConfiguredClockSpeed)
$bios = Get-CimInstance Win32_BIOS | Select-Object Manufacturer, SMBIOSBIOSVersion, ReleaseDate, SerialNumber

# Get-Tpm and Confirm-SecureBootUEFI need admin rights and report "off" without them.
# The TPM device (hardware id MSFT0101 = TPM 2.0, PNP0C31 = TPM 1.2) and the Secure Boot state key work for every user.
$tpmPresent = $false
$tpmEnabled = $false
$tpmVersion = "N/A"
$tpmDev = Get-PnpDevice -Class SecurityDevices -ErrorAction SilentlyContinue | Where-Object { $_.InstanceId -match 'MSFT0101|PNP0C31' } | Select-Object -First 1
if ($tpmDev) {
    $tpmPresent = $true
    $tpmEnabled = $tpmDev.Status -eq 'OK'
    $tpmVersion = if ($tpmDev.InstanceId -match 'MSFT0101') { "2.0" } else { "1.2" }
}

$sbEnabled = (Get-ItemProperty -Path "HKLM:\SYSTEM\CurrentControlSet\Control\SecureBoot\State" -ErrorAction SilentlyContinue).UEFISecureBootEnabled -eq 1

$physDisks = @(Get-PhysicalDisk -ErrorAction SilentlyContinue | Select-Object FriendlyName, MediaType, HealthStatus, Size, BusType)
$vols = @(Get-Volume -ErrorAction SilentlyContinue | Where-Object { $_.DriveLetter -ne $null } | Select-Object DriveLetter, FileSystemLabel, FileSystem, Size, SizeRemaining)

$result = [PSCustomObject]@{
    OS = $os
    Activation = $act
    Computer = $cs
    CPU = $cpu
    GPUs = $gpus
    MemoryChips = $memChips
    BIOS = $bios
    TPM = [PSCustomObject]@{
        Present = $tpmPresent
        Enabled = $tpmEnabled
        Version = $tpmVersion
    }
    SecureBoot = $sbEnabled
    PhysicalDisks = $physDisks
    Volumes = $vols
}

$result | ConvertTo-Json -Depth 4 -Compress

