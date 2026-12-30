$scope = 'User'
$key = $env:MT_VARIABLE
$processes = @{
    OLLAMA_MODELS = '^ollama($|[ _.-])'
    HF_HUB_CACHE = '^(py|pythonw?|hf|huggingface-cli|transformers)([0-9.]+)?$'
    lmStudio = '^(LM Studio|lms|llmster|llama-server|lmstudio.*)$'
    PIP_CACHE_DIR = '^(py|pythonw?|pip)([0-9.]+)?$'
    GRADLE_USER_HOME = '^(javaw?|gradle|gradlew|studio64|idea64)$'
    CARGO_HOME = '^(cargo(-.*)?|rustup|rustc|rustdoc|rust-analyzer|clippy-driver)$'
    RUSTUP_HOME = '^(cargo(-.*)?|rustup|rustc|rustdoc|rust-analyzer|clippy-driver)$'
    NPM_CONFIG_CACHE = '^(npm|npx)$'
}
if (!$processes.ContainsKey($key)) { throw 'Unsupported variable' }
$env:MT_BUSY='(?i)'+$processes[$key]
function Read-Setting {
    [Environment]::GetEnvironmentVariable($key,$scope)
}
function Assert-Idle {
    # Node also hosts unrelated services. Only inspect command lines locally, never return them.
    if ($key -eq 'NPM_CONFIG_CACHE') {
        $busy = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {
            !$_.CommandLine -or $_.CommandLine -match '(npm|npx)-cli\.js|[\\/]_npx[\\/]|[\\/]npm-cache[\\/]'
        }
        if ($busy) { throw 'active' }
    }
    if (Get-Process | Where-Object { $_.ProcessName -match $env:MT_BUSY }) {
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
    if ($env:MT_MODE -eq 'check') { return }
    if ($key -eq 'lmStudio') {
        if ($env:MT_MODE -notin 'copy','verify') { throw 'changed' }
        [Storage]::Migrate($key,$env:MT_SOURCE,$env:MT_TARGET,$env:MT_MODE,[int]$env:MT_COUNT,
            [long]$env:MT_BYTES,$env:MT_HASH)
        return
    }
    $current = Read-Setting
    if ($env:MT_MODE -eq 'rollback') {
        if ($current) { Set-Checked $env:MT_TARGET $null }
        [Console]::WriteLine('rollback')
        return
    }
    if ($key -eq 'HF_HUB_CACHE' -and ($env:HF_HOME -or $env:XDG_CACHE_HOME -or $env:HUGGINGFACE_HUB_CACHE -or $env:TRANSFORMERS_CACHE)) { throw 'changed' }
    if ($env:MT_MODE -in 'release','review') {
        if ($current -cne $env:MT_TARGET) { throw 'changed' }
    } elseif ($current -or [Environment]::GetEnvironmentVariable($key,'Process') -or
              ($key -eq 'PIP_CACHE_DIR' -and ($env:PIP_NO_CACHE_DIR -or $env:PIP_CONFIG_FILE)) -or
              [Environment]::GetEnvironmentVariable($key,'Machine')) { throw 'changed' }
    if ($env:MT_MODE -in 'copy','verify' -and $key -eq 'NPM_CONFIG_CACHE') {
        $config="$env:USERPROFILE\.npmrc"
        if ($env:NPM_CONFIG_USERCONFIG -or ((Test-Path -LiteralPath $config) -and
            (Select-String -LiteralPath $config -Pattern '^\s*cache\s*='))) { throw 'changed' }
    }
    if ($env:MT_MODE -in 'copy','verify' -and $key -eq 'PIP_CACHE_DIR') {
        $configs=@("$env:APPDATA\pip\pip.ini","$env:USERPROFILE\pip\pip.ini","$env:ProgramData\pip\pip.ini")
        if ($env:VIRTUAL_ENV) { $configs+="$env:VIRTUAL_ENV\pip.ini" }
        foreach ($ini in $configs) {
            if ((Test-Path -LiteralPath $ini) -and (Select-String -LiteralPath $ini -Pattern '^\s*(no[-_]cache[-_]dir|cache[-_]dir)\s*=')) {
                throw 'changed'
            }
        }
    }
    [Storage]::Migrate($key,$env:MT_SOURCE,$env:MT_TARGET,$env:MT_MODE,[int]$env:MT_COUNT,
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
