const { parentPort } = require('node:worker_threads')
const { createHash } = require('node:crypto')
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const readline = require('node:readline')
const { aiApps, aiRoots, catalog, normalize, eligible, classify, version } = require('./storage-rules.cjs')
let rules = catalog()
const send = (data) => parentPort.postMessage(data)
let limited = false
let child,
  cancelled = false,
  busy = false,
  ready = false,
  skipped = 0,
  inventory = false
let duplicates = [],
  rows = [],
  extensions = [],
  owners = new Map()
const native = fs.readFileSync(path.join(__dirname, 'Storage.cs'), 'utf8')
const header = "$ErrorActionPreference='Stop';[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);"
const compile = 'Add-Type -TypeDefinition $env:MT_CODE;'
async function run(script, env, receive, input = '', timeout = 0) {
  const cmd = Buffer.from(header + script, 'utf16le').toString('base64')
  child = spawn(
    path.join(process.env.SystemRoot, 'System32\\WindowsPowerShell\\v1.0\\powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', cmd],
    { windowsHide: true, env: { ...process.env, MT_CODE: native, ...env }, timeout }
  )
  const proc = child
  let error = ''
  proc.stderr.on('data', (b) => {
    if (error.length < 500) error += b
  })
  proc.stdin.on('error', () => {})
  if (Array.isArray(input)) proc.stdin.write(input[0] + '\n')
  else proc.stdin.end(input)
  const done = new Promise((resolve) => {
    proc.on('error', () => resolve(-1))
    proc.on('close', resolve)
  })
  for await (const line of readline.createInterface({ input: proc.stdout, crlfDelay: Infinity })) {
    if (!cancelled) receive(line)
  }
  const code = await done
  child = null
  if (cancelled) throw Error('cancelled')
  if (code !== 0) throw Error(error.slice(0, 300) || 'PowerShell')
}
function register(line) {
  const [app, p, source, publisher] = line.split('\t')
  if (!app || !p || !source) return
  const key = normalize(p)
  const owner = { app, source, publisher }
  owners.set(key, owner)
  const folder = path.dirname(key)
  if (
    /\.exe$/i.test(key) &&
    folder.split('\\').length > 2 &&
    !folder.startsWith(normalize(process.env.SystemRoot)) &&
    !owners.has(folder)
  )
    owners.set(folder, owner)
}
const appRoots = ['LOCALAPPDATA', 'APPDATA', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)']
  .map((k) => normalize(process.env[k] || ''))
  .concat(normalize(process.env.USERPROFILE + '\\AppData\\LocalLow'))
function add(line) {
  if (line.startsWith('!')) {
    skipped++
    if (rows[+line.slice(1)]) rows[+line.slice(1)].incomplete = true
    return
  }
  if (rows.length >= 1000000) {
    limited = true
    child.kill()
    return
  }
  const [pid, d, size, bytes, time, status, name, identity] = line.split('\t')
  if (!name) throw Error('Invalid metadata')
  const parent = rows[+pid],
    dir = d === '1'
  const p = parent && !parent.virtual ? parent.path + (parent.path.endsWith('\\') ? '' : '\\') + name : name
  const lower = name.toLowerCase()
  if (parent) {
    if (/^(package\.json|\.git|cargo\.toml|pyvenv\.cfg|uninstall\.log|build\.gradle(\.kts)?)$/.test(lower)) {
      ;(parent.markers ??= new Set()).add(lower)
    }
    if (/^(package\.json|cargo\.toml|build\.gradle(\.kts)?)$|\.spec$/.test(lower)) parent.project = name
    if (lower.endsWith('.exe')) parent.executable = true
    if (lower.endsWith('.py')) parent.python = true
  }
  rows.push({
    id: rows.length,
    parent: +pid,
    name: parent?.virtual ? path.basename(p) : name,
    path: p,
    dir,
    size: +size,
    bytes: +bytes,
    status,
    date: Number(time.slice(0, -4)) - 11644473600000,
    stamp: identity ? time : '',
    identity,
    files: dir ? 0 : 1,
    dirs: 0
  })
  if (rows.length % 4096 === 0) send({ progress: rows.length, skipped })
}
function summarize() {
  const ext = new Map(),
    apps = new Map(),
    folders = []
  for (const r of rows) {
    const parent = rows[r.parent],
      key = normalize(r.path)
    let owner = owners.get(key)
    if (r.dir) r.appRoot = appRoots.includes(key)
    if (r.virtual) continue
    let exact = rules.get(key)
    // Keep an application's context even when a nested directory is selected as the scan root.
    if (!exact && !parent) {
      let ancestor = path.dirname(key)
      while (ancestor !== path.dirname(ancestor)) {
        const rule = rules.get(ancestor)
        if (aiApps.has(rule?.app)) {
          let inherited = rule
          let current = ancestor
          for (const part of key.slice(ancestor.length + 1).split('\\')) {
            current = path.join(current, part)
            inherited = classify(current, true, inherited)
          }
          exact = inherited
          break
        }
        ancestor = path.dirname(ancestor)
      }
    }
    if (
      r.dir &&
      parent?.name.toLowerCase() === 'packages' &&
      /^(openai\.(chatgpt|codex)|claude)_.+/i.test(r.name)
    )
      exact ??= {
        app: /^claude/i.test(r.name) ? 'Claude Desktop' : /codex/i.test(r.name) ? 'Codex' : 'ChatGPT',
        kind: 'app',
        pattern: 'AppX'
      }
    Object.assign(r, classify(r.path, r.dir, parent, exact, owner, r.markers))
    if (r.kind === 'leftover' && (!inventory || limited || r.executable || r.incomplete)) r.kind = 'unknown'
    if (r.dir && r.kind === 'build' && r.tool === 'cargo clean') {
      r.target = 'Development\\Builds'
      r.tool = 'CARGO_TARGET_DIR'
    }
    r.evidence =
      owner && !aiApps.has(r.app)
        ? [owner.source, owner.app, owner.publisher].filter(Boolean).join(' · ')
        : r.pattern
    r.confidence = exact ? 'high' : owner || r.kind === 'protected' ? 'medium' : 'low'
    if (!limited && r.identity && !r.status && eligible(r.path, r.date)) {
      r.confidence = 'medium'
      r.kind = 'candidate'
      r.app = 'npm'
      r.evidence = 'npm-cache\\_logs · debug-*.log · >30 d'
    }
    if (r.dir && aiApps.has(r.app) && !['protected', 'auth', 'settings', 'chats'].includes(r.kind)) {
      if (parent?.tool === 'HF_HUB_CACHE' && /^(models|datasets|spaces)--/.test(r.name)) r.catalogItem = true
      if (parent?.tool === 'LM Studio' || rows[parent?.parent]?.tool === 'LM Studio') r.catalogItem = true
    }
    if (!r.dir && r.kind === 'model' && aiApps.has(r.app) && /\.(gguf|safetensors|onnx)$/i.test(r.name))
      r.catalogItem = true
    if (r.dir) continue
    const suffix = path.extname(r.name).toLowerCase() || '—'
    if (!ext.has(suffix)) ext.set(suffix, { name: suffix, size: 0, bytes: 0, files: 0, id: -1 })
    const group = ext.get(suffix)
    group.files++
    group.bytes += r.bytes
    group.size += r.size
    if (r.app) apps.set(r.app, (apps.get(r.app) || 0) + r.bytes)
  }
  extensions = [...ext.values()]
  for (let n = rows.length - 1; n > 0; n--) {
    const r = rows[n],
      parent = rows[r.parent]
    parent.bytes += r.bytes
    parent.size += r.size
    parent.files += r.files
    parent.dirs += r.dirs + Number(r.dir)
    if (r.dir && (r.parent === 0 || r.target || r.bytes >= 104857600)) folders.push(r)
  }
  const top = (m) => Object.fromEntries([...m].sort((a, b) => b[1] - a[1]).slice(0, 100))
  return { folders: top(folders.map((r) => [r.path, r.bytes])), apps: top(apps) }
}
async function scan(root, ai = false) {
  limited = false
  duplicates = []
  rows = []
  extensions = []
  owners.clear()
  skipped = 0
  ready = false
  send({ progress: 0 })
  inventory = false
  if (ai) {
    rows.push({
      id: 0,
      parent: -1,
      virtual: true,
      path: root,
      name: root,
      kind: 'unknown',
      dir: true,
      files: 0,
      dirs: 0,
      bytes: 0,
      size: 0
    })
  } else
    try {
      await run(
        fs.readFileSync(path.join(__dirname, 'StorageInventory.ps1'), 'utf8'),
        {},
        register,
        '',
        30000
      )
      inventory = owners.size > 0
    } catch {
      inventory = false
    }
  if (cancelled) throw Error('cancelled')
  try {
    if (ai) {
      const roots = aiRoots()
      if (!roots.length) throw Error('Profile unavailable')
      await run(compile + '[Storage]::ScanGroup($env:MT_ROOTS)', { MT_ROOTS: roots.join('|') }, add)
    } else await run(compile + '[Storage]::Scan($env:MT_ROOT)', { MT_ROOT: root }, add)
  } catch (e) {
    if (!limited || cancelled) throw e
  }
  if (!rows.length || !rows[0].dir) throw Error('Unavailable / reparse point')
  const summary = summarize()
  const disk = fs.statfsSync(ai ? process.env.USERPROFILE : root)
  ready = true
  send({
    summary: {
      ...summary,
      ai,
      limited,
      root,
      skipped,
      inventory,
      version,
      total: disk.blocks * disk.bsize,
      free: disk.bavail * disk.bsize,
      bytes: rows[0].bytes,
      files: rows[0].files,
      dirs: rows[0].dirs,
      size: rows[0].size,
      time: Date.now()
    }
  })
}
function query({ view, folder, sort, reverse, search, offset, expanded = [] }) {
  if (!ready) throw Error('Scan required')
  const open = new Set([folder, ...expanded])
  const term = search.toLowerCase()
  let list =
    view === 'duplicates'
      ? duplicates.slice()
      : view === 'extensions'
        ? extensions.slice()
        : rows.filter((r) => {
            if (r.virtual) return false
            if (!term && view === 'tree') return open.has(r.parent)
            if (view === 'files') return !r.dir
            if (view === 'folders') return r.dir && r.id !== 0
            if (view === 'move') return !!r.target && r.dir
            if (view === 'deep')
              return (
                r.catalogItem ||
                r.kind === 'candidate' ||
                r.kind === 'leftover' ||
                r.target ||
                (r.kind !== 'unknown' &&
                  (r.kind !== rows[r.parent]?.kind ||
                    r.app !== rows[r.parent]?.app ||
                    rules.has(normalize(r.path))))
              )
            return true
          })
  if (term)
    list = list.filter(
      (r) =>
        (r.path || r.name).toLowerCase().includes(term) ||
        r.app?.toLowerCase().includes(term) ||
        r.kind?.includes(term)
    )
  list.sort(
    (a, b) => (reverse ? -1 : 1) * (sort === 'name' ? a.name.localeCompare(b.name) : a[sort] - b[sort])
  )
  if (view === 'tree' && !term && expanded.length) {
    const children = new Map()
    for (const r of list) {
      if (!children.has(r.parent)) children.set(r.parent, [])
      children.get(r.parent).push(r)
    }
    list = []
    function visit(id, depth) {
      for (const r of children.get(id) || []) {
        r.depth = depth
        list.push(r)
        if (open.has(r.id)) visit(r.id, depth + 1)
      }
    }
    visit(folder, 0)
  }
  if (view === 'duplicates') list.sort((a, b) => a.group - b.group)
  const dir = rows[folder] || rows[0]
  return {
    items: list.slice(offset, offset + 100),
    count: list.length,
    folder: dir.path,
    up: dir.parent,
    bytes: dir.bytes
  }
}
// Hash only user media, never repositories, application data, system files or linked names.
async function findDuplicates() {
  if (!ready || limited) throw Error('Complete scan required')
  const sizes = new Map()
  const profile = normalize(process.env.USERPROFILE)
  for (const r of rows) {
    if (
      r.dir ||
      !r.size ||
      r.status ||
      r.app ||
      !['unknown', 'user'].includes(r.kind) ||
      !/\.(jpg|jpeg|png|webp|mp4|mov|mkv|mp3|wav|flac|pdf)$/i.test(r.name)
    )
      continue
    const key = normalize(r.path)
    if (
      !key.startsWith(profile + '\\') ||
      !/^(downloads|pictures|music|videos|documents)\\/i.test(key.slice(profile.length + 1)) ||
      /\\(\.[^\\]*|node_modules|appdata|credentials|projects)\\/i.test(key.slice(profile.length))
    )
      continue
    let parent = rows[r.parent]
    while (parent && !parent.project && !parent.markers?.has('.git') && !parent.app)
      parent = rows[parent.parent]
    if (parent) continue
    if (!sizes.has(r.size)) sizes.set(r.size, [])
    sizes.get(r.size).push(r)
  }
  const candidates = [...sizes.values()].filter((g) => g.length > 1).flat()
  if (candidates.length > 50000) throw Error('> 50,000')
  const groups = new Map()
  let processed = 0,
    failed = 0
  if (candidates.length) {
    const input = candidates
      .map((r) => [Buffer.from(r.path, 'utf16le').toString('base64'), r.size, r.date].join('|'))
      .join('\n')
    await run(
      compile +
        "while ($line=[Console]::ReadLine()) { $a=$line.Split('|'); try { [Console]::WriteLine([Storage]::Digest([Text.Encoding]::Unicode.GetString([Convert]::FromBase64String($a[0])),[long]$a[1],[long]$a[2])) } catch { [Console]::WriteLine('') } }",
      {},
      (hash) => {
        const row = candidates[processed++]
        if (!hash) failed++
        else {
          if (!groups.has(hash)) groups.set(hash, [])
          groups.get(hash).push(row)
        }
        if (processed % 100 === 0) send({ hashing: processed })
      },
      input
    )
  }
  duplicates = []
  let group = 0
  for (const files of [...groups.values()]
    .filter((g) => g.length > 1)
    .sort((a, b) => b[0].size - a[0].size)) {
    group++
    const recoverable = files.reduce((sum, r) => sum + r.bytes, 0) - Math.min(...files.map((r) => r.bytes))
    for (const row of files) duplicates.push({ ...row, group, recoverable })
  }
  return { failed, group }
}
async function destination({ id, folder }) {
  const r = rows[id]
  if (
    !ready ||
    !r?.dir ||
    !r.target ||
    !/^[a-z]:\\/i.test(folder) ||
    path.normalize(folder) !== folder ||
    normalize(folder) === normalize(r.path) ||
    normalize(folder).startsWith(normalize(r.path) + '\\')
  )
    throw Error('Invalid destination')
  const result = []
  await run(
    compile +
      '[Storage]::Destination($env:MT_TARGET);Get-Process | ForEach-Object { [Console]::WriteLine($_.ProcessName) }',
    { MT_TARGET: folder },
    (line) => result.push(line)
  )
  const [free, count, ...processes] = result
  if (r.tool === 'NPM_CONFIG_CACHE') {
    await run(migrationScript, { MT_VARIABLE: r.tool, MT_MODE: 'check' }, () => processes.push('npm'))
  }
  const apps = {
    Gradle: ['java', 'gradle'],
    npm: ['npm', 'npx'],
    pip: ['python', 'pip'],
    Cargo: ['cargo', 'rustc'],
    Rustup: ['rustup', 'rustc', 'cargo'],
    Ollama: ['ollama', 'ollama app', 'ollama_llama_server'],
    'Android SDK': ['studio64', 'adb', 'emulator'],
    'Hugging Face': ['python', 'pythonw', 'hf', 'huggingface-cli'],
    'LM Studio': ['lm studio', 'lms', 'llmster', 'llama-server']
  }
  const overlaps = Object.keys(sources).some((k) => {
    if (!process.env[k]) return false
    const base = normalize(process.env[k])
    const selected = normalize(folder)
    return selected === base || selected.startsWith(base + '\\') || base.startsWith(selected + '\\')
  })
  const tool = r.tool === 'LM Studio' ? 'lmStudio' : r.tool
  const migration =
    !limited &&
    !overlaps &&
    r.files > 0 &&
    Object.hasOwn(sources, tool) &&
    matchesSource(tool, r.path) &&
    allowedTarget(folder)
      ? tool
      : undefined
  return {
    folder: migration && migration !== 'PIP_CACHE_DIR' ? path.join(folder, r.app) : folder,
    migration,
    free: Number(free),
    occupied: Number(count) !== 0,
    running: processes.filter((p) => apps[r.app]?.includes(p.toLowerCase()))
  }
}
// Only the built-in default locations can be migration sources. Environment overrides stay read-only.
const sources = {
  OLLAMA_MODELS: path.join(process.env.USERPROFILE || '', '.ollama', 'models'),
  HF_HUB_CACHE: path.join(process.env.USERPROFILE || '', '.cache', 'huggingface', 'hub'),
  lmStudio: path.join(process.env.USERPROFILE || '', '.lmstudio', 'models'),
  PIP_CACHE_DIR: path.join(process.env.LOCALAPPDATA || '', 'pip', 'Cache'),
  NPM_CONFIG_CACHE: path.join(process.env.LOCALAPPDATA || '', 'npm-cache'),
  GRADLE_USER_HOME: path.join(process.env.USERPROFILE || '', '.gradle'),
  CARGO_HOME: path.join(process.env.USERPROFILE || '', '.cargo'),
  RUSTUP_HOME: path.join(process.env.USERPROFILE || '', '.rustup')
}
const legacyLM = path.join(process.env.USERPROFILE || '', '.cache', 'lm-studio', 'models')
function matchesSource(tool, p) {
  return [sources[tool], ...(tool === 'lmStudio' ? [legacyLM] : [])].some(
    (s) => normalize(s) === normalize(p)
  )
}
const migrationCode = '\n' + fs.readFileSync(path.join(__dirname, 'StorageMigration.cs'), 'utf8')
const migrationScript = fs.readFileSync(path.join(__dirname, 'StorageMigration.ps1'), 'utf8')
function allowedTarget(folder) {
  if (
    typeof folder !== 'string' ||
    !/^[A-Za-z]:\\[^\\]/.test(folder) ||
    /[%\r\n\t:]/.test(folder.slice(2)) ||
    path.normalize(folder) !== folder ||
    folder.length > 230 ||
    folder.split('\\').some((part) => /[ .]$/.test(part))
  )
    return false
  const key = normalize(folder)
  const blocked = [
    ...Object.values(sources),
    legacyLM,

    process.env.SystemRoot,
    process.env.ProgramFiles,
    process.env['ProgramFiles(x86)'],
    process.env.ProgramData
  ]
  return !blocked.some(
    (p) =>
      p &&
      (normalize(p) === key || key.startsWith(normalize(p) + '\\') || normalize(p).startsWith(key + '\\'))
  )
}
let approved
async function migrate({ mode, plan }) {
  const variable = plan.variable
  if (!Object.hasOwn(sources, variable)) throw Error('changed')
  const source = plan.source
  if (variable === 'lmStudio' && !['copy', 'verify'].includes(mode)) throw Error('changed')
  if (['OLLAMA_MODELS', 'HF_HUB_CACHE'].includes(variable) && ['review', 'release'].includes(mode))
    throw Error('changed')
  const selection = approved
  approved = undefined
  if (mode === 'release' && (selection?.variable !== variable || selection.signature !== plan.signature))
    throw Error('changed')
  if (
    !['copy', 'verify', 'review', 'release', 'rollback'].includes(mode) ||
    !matchesSource(variable, source) ||
    !allowedTarget(plan.folder)
  )
    throw Error('changed')
  if (mode === 'copy') {
    const row = rows[plan.row]
    if (
      !ready ||
      limited ||
      !row?.dir ||
      (row.tool === 'LM Studio' ? 'lmStudio' : row.tool) !== variable ||
      row.path !== plan.source ||
      !row.files ||
      row.files !== plan.files ||
      row.size !== plan.size
    )
      throw Error('changed')
    const check = await destination({
      id: plan.row,
      folder: variable === 'PIP_CACHE_DIR' ? plan.folder : path.dirname(plan.folder)
    })
    if (check.migration !== variable || check.folder !== plan.folder) throw Error('changed')
    if (check.occupied || check.free < row.size) throw Error('files')
    if (check.running.length) throw Error('active')
  }
  if (['release', 'verify', 'review'].includes(mode) && !/^[a-zA-Z0-9+/]{43}=$/.test(plan.signature))
    throw Error('changed')
  const paths = []
  let result,
    failure,
    switched = false
  let progress = 0,
    bytesChecked = 0
  send({ migration: mode, progress })
  await run(
    'Add-Type -TypeDefinition ($env:MT_CODE+$env:MT_EXTENSION);' + migrationScript,
    {
      MT_EXTENSION: migrationCode,
      MT_VARIABLE: variable,
      MT_APPROVED: mode === 'release' ? selection.hash : '',
      MT_SOURCE: source,
      MT_TARGET: plan.folder,
      MT_MODE: mode,
      MT_HASH: plan.signature || '',
      MT_COUNT: String(plan.files),
      MT_BYTES: String(plan.size)
    },
    (line) => {
      const [event, value, count, bytes] = line.split('|')
      if (event === 'path') paths.push(value)
      if (event === 'failed') failure = value
      if (event === 'bytes' || event === 'progress') {
        if (event === 'bytes') bytesChecked = Number(value)
        else progress = Number(value)
        send({ migration: mode, progress, bytesChecked, bytesTotal: plan.size * 2 })
      }
      if (event === 'verified') result = { signature: value, eligible: Number(count), reclaim: Number(bytes) }
      if (event === 'active-setting' || event === 'rollback') switched = true
    }
  )
  if (failure) throw Error(failure)
  if (mode !== 'rollback' && !result) throw Error('files')
  if (variable !== 'lmStudio' && (mode === 'verify' || mode === 'rollback')) {
    if (!switched) throw Error('setting')
    if (mode === 'verify') process.env[variable] = plan.folder
    else delete process.env[variable]
    rules = catalog()
  }
  if (mode === 'review') {
    if (paths.length !== plan.eligible || result.eligible !== plan.eligible) throw Error('changed')
    approved = {
      variable,
      signature: plan.signature,
      hash: createHash('sha256').update(paths.join('\n')).digest('base64')
    }
    return paths
  }
  if (mode !== 'copy') ready = false
  return result
}
function preview(ids) {
  if (!ready || !Array.isArray(ids) || !ids.length || ids.length > 100) throw Error('Invalid selection')
  return [...new Set(ids)].map((id) => {
    const r = rows[id]
    if (!Number.isInteger(id) || r?.kind !== 'candidate' || !eligible(r.path, r.date))
      throw Error('Invalid selection')
    return r
  })
}
let awaitingCommit
async function clean({ ids, entries, mode }) {
  const recover = mode === 'restore' || mode === 'purge'
  const logs = recover
    ? entries.map((e) => ({ path: e.stored, identity: e.identity, stamp: e.stamp }))
    : preview(ids)
  const targets = logs.map((r, n) => {
    const e = entries?.[n]
    if (!e) return ''
    if (
      (e.digest !== undefined && !/^[a-zA-Z0-9+/]{43}=$/.test(e.digest)) ||
      !eligible(e.original, Math.floor(Number(e.stamp) / 10000) - 11644473600000) ||
      !/^[a-z]:\\/i.test(e.stored) ||
      path.normalize(e.stored) !== e.stored ||
      e.stored.slice(2).includes(':') ||
      !/^[a-f0-9-]{36}$/.test(e.id) ||
      path.basename(e.stored) !== e.id + '.mtq' ||
      !/^\d+-\d+-\d+$/.test(e.identity) ||
      !/^\d+$/.test(e.stamp) ||
      (!recover && (e.original !== r.path || r.identity !== e.identity))
    )
      throw Error('Invalid manifest')
    return mode === 'restore' ? e.original : mode === 'purge' ? '' : e.stored
  })
  const free = () => {
    const s = fs.statfsSync(logs[0].path.slice(0, 3))
    return s.bavail * s.bsize
  }
  const before = free()
  send({ progress: 0 })
  let active = 0,
    removed = 0,
    processed = 0
  const input = logs.map((r, n) =>
    [
      Buffer.from(r.path, 'utf16le').toString('base64'),
      r.identity,
      r.stamp,
      Buffer.from(targets[n], 'utf16le').toString('base64'),
      entries?.[n]?.digest || ''
    ].join('|')
  )
  try {
    await run(
      compile +
        `
      while ($line=[Console]::ReadLine()) {
        $parts=$line.Split('|')
        try {
          if (Get-Process node,npm -ErrorAction SilentlyContinue) { [Console]::WriteLine('active'); continue }
          [Storage]::RemoveLog([Text.Encoding]::Unicode.GetString([Convert]::FromBase64String($parts[0])),$parts[1],$parts[2],[Text.Encoding]::Unicode.GetString([Convert]::FromBase64String($parts[3])),$parts[4])
          [Console]::WriteLine('ok')
        } catch { [Console]::WriteLine('skip') }
      }`,
      {},
      (line) => {
        if (line.startsWith('ready|')) {
          const [, identity, digest, bytes] = line.split('|')
          if (mode === 'restore') child.stdin.write('commit\n')
          else {
            awaitingCommit = entries[processed].id
            send({ prepare: awaitingCommit, identity, digest, bytes: Number(bytes) })
          }
          return
        }
        if (line === 'active') active++
        if (line === 'ok') removed++
        if (entries) send({ manifest: entries[processed].id, mode, ok: line === 'ok' })
        send({ progress: ++processed })
        if (processed < input.length) child.stdin.write(input[processed] + '\n')
        else child.stdin.end()
      },
      input,
      300000
    )
  } finally {
    awaitingCommit = undefined
    ready = false
    send({
      cleanup: {
        mode,
        removed,
        skipped: logs.length - removed,
        active,
        delta: free() - before,
        time: Date.now(),
        cancelled
      }
    })
  }
}
parentPort.on('message', async ({ id, action, data }) => {
  if (action === 'ack' && awaitingCommit && data.id === awaitingCommit) {
    awaitingCommit = undefined
    child?.stdin.write(data.ok ? 'commit\n' : 'abort\n')
    return
  }
  if (action === 'cancel') {
    cancelled = true
    child?.kill()
    return
  }
  if (busy) return send({ id, error: 'Busy' })
  busy = true
  cancelled = false
  try {
    let result
    switch (action) {
      case 'ai':
        await scan(process.env.USERPROFILE + ' [AI]', true)
        break
      case 'scan':
        await scan(data)
        break
      case 'query':
        result = query(data)
        break
      case 'duplicates':
        result = await findDuplicates()
        break
      case 'destination':
        result = await destination(data)
        break
      case 'migrate':
        result = await migrate(data)
        break
      case 'preview':
        result = preview(data)
        break
      case 'clean':
        await clean(data)
        break
      case 'location':
        if (!ready || !Number.isInteger(data) || !rows[data] || rows[data].virtual)
          throw Error('Invalid path')
        result = rows[data]
        break
      default:
        throw Error('Invalid operation')
    }
    send({ id, result })
  } catch (e) {
    child?.kill()
    send({ id, error: e.message })
  } finally {
    busy = false
  }
})
parentPort.on('close', () => child?.kill())
