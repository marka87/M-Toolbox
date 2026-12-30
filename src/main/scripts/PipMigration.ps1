$scope = 'User'
$key = 'PIP_CACHE_DIR'
function Read-Setting {
    [Environment]::GetEnvironmentVariable($key,$scope)
}
function Assert-Idle {
    if (Get-Process | Where-Object { $_.ProcessName -match '^(py|pythonw?|pip)([0-9.]+)?$' }) {
        throw 'active'
    }
}
function Set-Checked($expected,$next) {
    Assert-Idle
    if ([string](Read-Setting) -cne [string]$expected) { throw 'changed' }
    [Environment]::SetEnvironmentVariable($key,$next,$scope)
    if ([string](Read-Setting) -cne [string]$next) { throw 'setting' }
}
try {
    Assert-Idle
    $current = Read-Setting
    if ($env:MT_MODE -eq 'rollback') {
        if ($current) { Set-Checked $env:MT_TARGET $null }
        [Console]::WriteLine('rollback')
        return
    }
    if ($env:MT_MODE -in 'release','review') {
        if ($current -cne $env:MT_TARGET) { throw 'changed' }
    } elseif ($current -or $env:PIP_CACHE_DIR -or $env:PIP_NO_CACHE_DIR -or $env:PIP_CONFIG_FILE -or
              [Environment]::GetEnvironmentVariable($key,'Machine')) { throw 'changed' }
    if ($env:MT_MODE -in 'copy','verify') {
        $configs=@("$env:APPDATA\pip\pip.ini","$env:USERPROFILE\pip\pip.ini","$env:ProgramData\pip\pip.ini")
        if ($env:VIRTUAL_ENV) { $configs+="$env:VIRTUAL_ENV\pip.ini" }
        foreach ($ini in $configs) {
            if ((Test-Path -LiteralPath $ini) -and (Select-String -LiteralPath $ini -Pattern '^\s*(no[-_]cache[-_]dir|cache[-_]dir)\s*=')) {
                throw 'changed'
            }
        }
    }
    [Storage]::PipCache($env:MT_SOURCE,$env:MT_TARGET,$env:MT_MODE,[int]$env:MT_COUNT,
        [long]$env:MT_BYTES,$env:MT_HASH)
    if ($env:MT_MODE -eq 'verify') {
        Set-Checked $null $env:MT_TARGET
        [Console]::WriteLine('active-setting')
    }
} catch {
    $reason=$_.Exception.Message
    if ($reason -notin 'active','changed','setting') { $reason='files' }
    [Console]::WriteLine('failed|'+$reason)
}
