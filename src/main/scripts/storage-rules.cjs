const path = require('node:path').win32
const version = 1
const expand = (pattern, env = process.env) =>
  pattern.replace(/%([^%]+)%/g, (_, key) => env[key] || '%' + key + '%')
const normalize = (p) => p.replace(/\\+$/, '').toLowerCase()

// Pattern, owner, classification, official setting/tool, destination suggestion
const rules = [
  ['%USERPROFILE%\\.gradle', 'Gradle', 'app', 'GRADLE_USER_HOME', 'DevCache\\Gradle'],
  ['%USERPROFILE%\\.gradle\\caches', 'Gradle', 'cache'],
  ['%USERPROFILE%\\.gradle\\wrapper\\dists', 'Gradle Wrapper', 'cache'],
  ['%USERPROFILE%\\.gradle\\daemon', 'Gradle Daemon', 'app'],
  ['%USERPROFILE%\\.m2\\repository', 'Maven', 'app', 'settings.xml'],
  [
    '%LOCALAPPDATA%\\Android\\Sdk',
    'Android SDK',
    'app',
    'Android Studio SDK Manager',
    'Development\\AndroidSDK'
  ],
  ['%USERPROFILE%\\.android\\avd', 'Android Emulator', 'disk', 'Device Manager'],
  ['%LOCALAPPDATA%\\npm-cache', 'npm', 'cache', 'npm config set cache', 'DevCache\\npm'],
  ['%LOCALAPPDATA%\\npm-cache\\_logs', 'npm', 'logs'],
  ['%LOCALAPPDATA%\\pnpm\\store', 'pnpm', 'app', 'pnpm store prune'],
  ['%LOCALAPPDATA%\\Yarn\\Cache', 'Yarn', 'cache', 'yarn cache clean'],
  ['%LOCALAPPDATA%\\electron\\Cache', 'Electron', 'cache'],
  ['%LOCALAPPDATA%\\electron-builder\\Cache', 'electron-builder', 'cache'],
  ['%LOCALAPPDATA%\\pip\\Cache', 'pip', 'cache', 'PIP_CACHE_DIR', 'DevCache\\pip'],
  ['%USERPROFILE%\\.cargo', 'Cargo', 'app', 'CARGO_HOME', 'DevCache\\Cargo'],
  ['%USERPROFILE%\\.cargo\\registry\\cache', 'Cargo', 'cache'],
  ['%USERPROFILE%\\.cargo\\git', 'Cargo Git', 'app'],
  ['%USERPROFILE%\\.rustup', 'Rustup', 'app', 'RUSTUP_HOME', 'Development\\Rustup'],
  ['%USERPROFILE%\\.rustup\\toolchains', 'Rustup', 'app', 'rustup toolchain list'],
  ['%USERPROFILE%\\.nuget\\packages', 'NuGet', 'app', 'dotnet nuget locals all --list'],
  ['%LOCALAPPDATA%\\Microsoft\\VisualStudio', 'Visual Studio', 'app'],
  ['%APPDATA%\\Code', 'VS Code', 'app'],
  ['%LOCALAPPDATA%\\JetBrains', 'JetBrains', 'app'],
  ['%LOCALAPPDATA%\\Docker', 'Docker', 'disk', 'docker system df'],
  ['%LOCALAPPDATA%\\wsl', 'WSL', 'disk', 'wsl --list --verbose'],
  ['%USERPROFILE%\\.codex', 'Codex', 'app'],
  ['%USERPROFILE%\\.claude', 'Claude Code', 'app'],
  ['%APPDATA%\\Claude', 'Claude Desktop', 'app'],
  ['%APPDATA%\\ChatGPT', 'ChatGPT', 'app'],
  ['%USERPROFILE%\\.lmstudio', 'LM Studio', 'app'],
  ['%USERPROFILE%\\.lmstudio\\models', 'LM Studio', 'model', 'LM Studio', 'AI\\Models\\LMStudio'],
  ['%USERPROFILE%\\.cache\\lm-studio\\models', 'LM Studio', 'model', 'LM Studio', 'AI\\Models\\LMStudio'],
  ['%USERPROFILE%\\.ollama\\models', 'Ollama', 'model', 'OLLAMA_MODELS', 'AI\\Models\\Ollama'],
  ['%USERPROFILE%\\.cache\\huggingface', 'Hugging Face', 'app', 'HF_HOME', 'AI\\HuggingFace'],
  ['%USERPROFILE%\\.cache\\huggingface\\hub', 'Hugging Face', 'model'],
  ['%USERPROFILE%\\Downloads', '', 'user', 'shell:Downloads', 'Downloads'],
  ['%USERPROFILE%\\Documents', '', 'user'],
  ['%USERPROFILE%\\Desktop', '', 'user'],
  ['%SystemRoot%', 'Windows', 'system'],
  [
    '%SystemRoot%\\WinSxS',
    'Windows Components',
    'system',
    'DISM /Online /Cleanup-Image /AnalyzeComponentStore'
  ],
  ['%SystemRoot%\\Installer', 'Windows Installer', 'protected'],
  ['%SystemRoot%\\SoftwareDistribution\\Download', 'Windows Update', 'system'],
  ['%SystemRoot%\\Minidump', 'Windows', 'logs'],
  [
    '%SystemRoot%\\ServiceProfiles\\NetworkService\\AppData\\Local\\Microsoft\\Windows\\DeliveryOptimization',
    'Delivery Optimization',
    'system'
  ],
  ['%SystemDrive%\\Windows.old', 'Windows', 'system'],
  ['%SystemDrive%\\$WINDOWS.~BT', 'Windows Setup', 'system'],
  ['%SystemDrive%\\hiberfil.sys', 'Windows', 'system', 'powercfg /a'],
  ['%SystemDrive%\\pagefile.sys', 'Windows', 'system'],
  ['%SystemDrive%\\swapfile.sys', 'Windows', 'system'],
  ['%ProgramData%\\Microsoft\\Windows\\WER', 'Windows Error Reporting', 'logs'],
  ['%LOCALAPPDATA%\\CrashDumps', 'Windows', 'logs'],
  ['%LOCALAPPDATA%\\D3DSCache', 'DirectX', 'cache'],
  ['%LOCALAPPDATA%\\NVIDIA\\DXCache', 'NVIDIA', 'cache'],
  ['%LOCALAPPDATA%\\AMD\\DxCache', 'AMD', 'cache']
]
function catalog(env = process.env) {
  const map = new Map()
  for (const [pattern, app, kind, tool = '', target = ''] of rules) {
    const source = expand(pattern, env)
    if (!/^[a-z]:\\/i.test(source)) continue
    const override = /^[A-Z_]+$/.test(tool) && env[tool]
    map.set(normalize(source), { app, kind, tool, target: override ? '' : target, pattern })
    if (override && /^[a-z]:\\/i.test(override))
      map.set(normalize(override), { app, kind, tool, target, pattern: tool })
  }
  return map
}
const logName = /^\d{4}-\d\d-\d\dT\d\d_\d\d_\d\d_\d{3}Z-debug-\d+\.log$/i
function eligible(p, stamp, env = process.env) {
  return (
    !!env.LOCALAPPDATA &&
    path.normalize(p) === p &&
    normalize(path.dirname(p)) === normalize(path.join(env.LOCALAPPDATA, 'npm-cache', '_logs')) &&
    logName.test(path.basename(p)) &&
    stamp > 0 &&
    stamp < Date.now() - 30 * 86400000
  )
}
function classify(p, dir, parent, exact, owner, markers = new Set()) {
  const name = path.basename(p).toLowerCase()
  const app = owner?.app || exact?.app || parent?.app || ''
  const hit = (kind, pattern, tool = '') => ({ kind, pattern, tool, app })
  if (
    /^(\.git|\.ssh|\.env($|\.)|\.aws|credentials|auth\.json|sessions|conversations|projects|config(\.|$))|\.(db|sqlite3?|pfx|pem|jks|key|keystore)$/i.test(
      name
    )
  )
    return hit('protected', name)
  if (exact) return exact
  if (parent?.kind === 'protected') return hit('protected', parent.pattern)
  if (/^[a-z]:\\(\$recycle\.bin|system volume information)$/i.test(p)) return hit('system', name)
  if (parent?.kind === 'system') return hit('system', parent.pattern)
  if (/\.(vhdx?|vmdk|vdi|qcow2)$/.test(name) || (/sandbox|virtualization/.test(name) && app))
    return hit('disk', name)
  if (/\.(gguf|safetensors)$/.test(name)) return hit('model', name)
  if (dir && markers.has('pyvenv.cfg')) return hit('dependency', 'pyvenv.cfg')
  if (dir && name === 'node_modules' && parent?.markers?.has('package.json'))
    return hit('dependency', 'package.json')
  if (dir && name === 'target' && parent?.markers?.has('cargo.toml'))
    return hit('build', 'Cargo.toml', 'cargo clean')
  if (dir && /^(build|dist|release)$/.test(name) && parent?.project) return hit('build', parent.project)
  if (dir && name === '__pycache__' && parent?.python) return hit('cache', '*.py + __pycache__')
  if (dir && app && /^(cache|code cache|gpucache|logs)$/.test(name))
    return hit(name === 'logs' ? 'logs' : 'cache', name)
  if (/\.(apk|aab)$/.test(name) && parent?.kind === 'build') return hit('build', parent.pattern)
  if (dir && (markers.has('.git') || markers.has('cargo.toml') || markers.has('package.json')))
    return hit('user', 'project')
  if (owner) return hit('app', owner.source)
  if (dir && parent?.appRoot && !app && markers.has('uninstall.log') && !parent.incomplete)
    return hit('leftover', 'uninstall.log')
  if (parent && ['cache', 'disk', 'model', 'dependency', 'build', 'logs'].includes(parent.kind))
    return hit(parent.kind, parent.pattern)
  if (app) return hit('app', parent?.pattern || app)
  return hit(parent?.kind === 'user' ? 'user' : 'unknown', '')
}
module.exports = { version, expand, normalize, catalog, eligible, classify }
