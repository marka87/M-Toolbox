import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { Worker } from 'node:worker_threads'
import { execFileSync } from 'node:child_process'
import ts from 'typescript'
import rules from '../src/main/scripts/storage-rules.cjs'

const env = { USERPROFILE: 'C:\\Profile', LOCALAPPDATA: 'C:\\Profile\\AppData\\Local' }
const name = '2025-01-01T10_10_10_111Z-debug-0.log'
test('rules require context and protect secrets, projects and unknown items', () => {
  const { classify, catalog, expand, normalize } = rules
  assert.equal(expand('%USERPROFILE%\\x', env), 'C:\\Profile\\x')
  assert.equal(catalog(env).get(normalize('C:\\Profile\\.Gradle\\caches')).kind, 'cache')
  assert.equal(classify('C:\\data\\cache', true).kind, 'unknown')
  assert.equal(classify('D:\\src\\.env', false, { app: 'npm' }).kind, 'protected')
  assert.equal(classify('D:\\src\\.git', true).kind, 'protected')
  assert.equal(classify('D:\\src', true, null, null, null, new Set(['package.json'])).kind, 'user')
  assert.equal(classify('D:\\data\\vm.vhdx', false).kind, 'disk')
  assert.equal(
    classify('D:\\app', true, { appRoot: true }, null, null, new Set(['uninstall.log'])).kind,
    'leftover'
  )
})
test('only old direct npm debug logs qualify', () => {
  const p = env.LOCALAPPDATA + '\\npm-cache\\_logs\\'
  assert.ok(rules.eligible(p + name, 1, env))
  for (const file of ['..\\_logs\\' + name, 'notes.log', 'auth.json', 'sub\\' + name, name + ':extra'])
    assert.ok(!rules.eligible(p + file, 1, env))
  assert.ok(!rules.eligible(p + name, Date.now(), env))
})
test('growth compares only common entries and sorts descending', async () => {
  const code = ts.transpileModule(fs.readFileSync('src/shared/storage.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
  }).outputText
  const { growth } = await import('data:text/javascript,' + encodeURIComponent(code))
  assert.deepEqual(growth({ a: 5, b: 12, c: 4 }, { a: 6, b: 5 }), [
    { key: 'b', delta: 7 },
    { key: 'a', delta: -1 }
  ])
})
const windows = { skip: process.platform !== 'win32', timeout: 60000 }
function temp(t) {
  const p = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-storage-'))
  t.after(() => fs.rmSync(p, { recursive: true, force: true }))
  return p
}
function client(t, root) {
  const worker = new Worker('./src/main/scripts/storage-worker.cjs', {
    env: { ...process.env, USERPROFILE: root, LOCALAPPDATA: root }
  })
  t.after(() => worker.terminate())
  const events = []
  worker.on('message', (m) => {
    if (!m.id) events.push(m)
  })
  let serial = 0
  const call = (action, data) =>
    new Promise((resolve, reject) => {
      const id = ++serial
      function receive(m) {
        if (m.id !== id) return
        worker.off('message', receive)
        if (m.error) reject(Error(m.error))
        else resolve(m.result)
      }
      worker.on('message', receive)
      worker.postMessage({ id, action, data })
    })
  return { call, events, worker }
}
test(
  'real NTFS worker deduplicates hardlinks, avoids junction loops and limits preview',
  windows,
  async (t) => {
    const root = temp(t)
    const dir = path.join(root, 'npm-cache', '_logs')
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(dir, name)
    fs.writeFileSync(file, '0 verbose cli test')
    fs.utimesSync(file, 1000, 1000)
    fs.writeFileSync(path.join(root, 'a'), Buffer.alloc(10240))
    fs.linkSync(path.join(root, 'a'), path.join(root, 'b'))
    fs.symlinkSync(root, path.join(root, 'loop'), 'junction')
    const long = path.join(root, 'a'.repeat(160), 'b'.repeat(140))
    fs.mkdirSync(long, { recursive: true })
    fs.writeFileSync(path.join(long, 'text'), 'hi')
    const media = path.join(root, 'Pictures')
    fs.mkdirSync(media)
    for (const [file, text] of [
      ['1.jpg', 'same'],
      ['2.jpg', 'same'],
      ['3.jpg', 'diff']
    ])
      fs.writeFileSync(path.join(media, file), text)
    const { call, events } = client(t, root)
    await call('scan', root)
    const s = events.at(-1).summary
    assert.equal(s.files, 7)
    assert.equal(s.skipped, 1)
    const { items } = await call('query', {
      view: 'files',
      sort: 'bytes',
      reverse: true,
      offset: 0,
      search: ''
    })
    assert.equal(items.filter((r) => r.status === 'link' && r.bytes === 0).length, 1)
    assert.ok(items[0].bytes >= 10240)
    const candidate = items.find((r) => r.name === name)
    assert.equal((await call('preview', [candidate.id]))[0].path, file)
    await assert.rejects(call('preview', [items[0].id]))
    const dup = await call('duplicates')
    assert.deepEqual(dup, { failed: 0, group: 1 })
    const matches = await call('query', {
      view: 'duplicates',
      sort: 'bytes',
      reverse: true,
      offset: 0,
      search: ''
    })
    assert.equal(matches.count, 2)
    assert.ok(matches.items.every((r) => ['1.jpg', '2.jpg'].includes(r.name)))
    const move = await call('query', { view: 'move', sort: 'bytes', reverse: true, offset: 0, search: '' })
    const tree = await call('query', {
      view: 'tree',
      folder: 0,
      expanded: [move.items[0].id],
      sort: 'name',
      reverse: false,
      offset: 0,
      search: ''
    })
    assert.equal(tree.items.find((r) => r.name === '_logs').depth, 1)
    const target = await call('destination', { id: move.items[0].id, folder: media })
    assert.equal(target.occupied, true)
    assert.ok(target.free > 0)
    await assert.rejects(call('destination', { id: move.items[0].id, folder: dir }))
    await assert.rejects(call('scan', path.join(root, 'loop', 'npm-cache')))
  }
)
test('cancel stops the scan without publishing a snapshot', windows, async (t) => {
  const root = temp(t)
  const { call, worker, events } = client(t, root)
  const job = call('scan', root)
  worker.postMessage({ action: 'cancel' })
  await assert.rejects(job, /cancelled/)
  assert.ok(!events.some((m) => m.summary))
})
test('exclusive handle rejects locked, changed, offline and unrecognized logs', windows, (t) => {
  const root = temp(t)
  const p = path.join(root, name)
  const script = String.raw`
    $ErrorActionPreference='Stop'
    Add-Type -TypeDefinition (Get-Content -Raw src/main/scripts/Storage.cs)
    $p=$env:MT_TEST
    function Check-Refused {
      try { [Storage]::RemoveLog($p,$id,$stamp) } catch { return }
      throw 'unsafe deletion'
    }
    function Get-Row {
      $output=[IO.StringWriter]::new()
      $prior=[Console]::Out
      [Console]::SetOut($output)
      try { [Storage]::Scan((Split-Path $p)) } finally { [Console]::SetOut($prior) }
      return ($output.ToString().Trim().Split([char]10)[-1].Trim().Split([char]9))
    }
    [IO.File]::WriteAllText($p,'user notes')
    [IO.File]::SetLastWriteTimeUtc($p,[DateTime]::UtcNow.AddDays(-40))
    $row=Get-Row
    $id=$row[7];$stamp=$row[4]
    Check-Refused
    [IO.File]::WriteAllText($p,'0 verbose cli test')
    [IO.File]::SetLastWriteTimeUtc($p,[DateTime]::UtcNow.AddDays(-50))
    Check-Refused
    $row=Get-Row
    $id=$row[7];$stamp=$row[4]
    $lock=[IO.File]::Open($p,'Open','Read','None')
    try { Check-Refused } finally { $lock.Close() }
    [IO.File]::SetAttributes($p,[IO.FileAttributes]::Offline)
    if ((Get-Row) -ne '!0') { throw 'offline not skipped' }
    [IO.File]::SetAttributes($p,[IO.FileAttributes]::Normal)
    $q=$p+'.quarantine'
    [Storage]::RemoveLog($p,$id,$stamp,$q)
    [IO.File]::WriteAllText($p,'keep')
    try { [Storage]::RemoveLog($q,$id,$stamp,$p) } catch {}
    if ([IO.File]::ReadAllText($p) -ne 'keep') { throw 'overwrite' }
    [IO.File]::Delete($p)
    [Storage]::RemoveLog($q,$id,$stamp,$p)
    [Storage]::RemoveLog($p,$id,$stamp)
  `
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    env: { ...process.env, MT_TEST: p }
  })
  assert.equal(fs.existsSync(p), false)
})

test(
  'NTFS transfer requires acknowledgement, verifies content and restores without overwriting',
  windows,
  (t) => {
    const root = temp(t)
    if (path.parse(root).root.toLowerCase() === path.parse(process.cwd()).root.toLowerCase())
      return t.skip('requires workspace and TEMP on separate drives')
    const other = fs.mkdtempSync(path.resolve('mt-quarantine-test-'))
    t.after(() => fs.rmSync(other, { recursive: true, force: true }))
    const p = path.join(root, name),
      q = path.join(other, 'test.mtq')
    const content = '0 verbose cli test ' + 'x'.repeat(100000)
    fs.writeFileSync(p, content)
    fs.utimesSync(p, 1000000000, 1000000000)
    const script = String.raw`
    $ErrorActionPreference='Stop'
    Add-Type -TypeDefinition (Get-Content -Raw src/main/scripts/Storage.cs)
    $p=$env:MT_TEST
    $q=$env:MT_DEST
    $output=[IO.StringWriter]::new()
    $prior=[Console]::Out
    [Console]::SetOut($output)
    [Storage]::Scan((Split-Path $p))
    $row=$output.ToString().Trim().Split([char]10)[-1].Trim().Split([char]9)
    $id=$row[7];$stamp=$row[4]
    Set-Content -LiteralPath $p -Stream Extra -Value 'keep'
    [IO.File]::SetLastWriteTimeUtc($p,[DateTime]::FromFileTimeUtc([long]$stamp))
    [Console]::SetIn([IO.StringReader]::new('commit'))
    try { [Storage]::RemoveLog($p,$id,$stamp,$q) } catch {}
    if (!(Test-Path $p) -or (Test-Path $q)) { throw 'alternate stream lost' }
    [IO.File]::WriteAllText($p+'.new',[IO.File]::ReadAllText($p))
    [IO.File]::Delete($p)
    [IO.File]::Move($p+'.new',$p)
    [IO.File]::SetLastWriteTimeUtc($p,[DateTime]::FromFileTimeUtc([long]$stamp))
    [Storage]::Scan((Split-Path $p))
    $id=$output.ToString().Trim().Split([char]10)[-1].Trim().Split([char]9)[7]
    [Console]::SetIn([IO.StringReader]::new('abort'))
    try { [Storage]::RemoveLog($p,$id,$stamp,$q) } catch {}
    if (!(Test-Path $p) -or (Test-Path $q)) { throw 'unacknowledged transfer' }
    [Console]::SetIn([IO.StringReader]::new('commit'))
    [Storage]::RemoveLog($p,$id,$stamp,$q)
    $ready=$output.ToString().Trim().Split([char]10)[-1].Trim().Split('|')
    if ((Test-Path $p) -or !(Test-Path $q)) { throw 'transfer failed' }
    [Console]::SetIn([IO.StringReader]::new('commit'))
    try { [Storage]::RemoveLog($q,$ready[1],$stamp,$p,'wrong') } catch {}
    if ((Test-Path $p) -or !(Test-Path $q)) { throw 'hash bypass' }
    [IO.File]::WriteAllText($p,'keep')
    try { [Storage]::RemoveLog($q,$ready[1],$stamp,$p,$ready[2]) } catch {}
    if ([IO.File]::ReadAllText($p) -ne 'keep') { throw 'overwrite' }
    [IO.File]::Delete($p)
    [Console]::SetIn([IO.StringReader]::new('commit'))
    [Storage]::RemoveLog($q,$ready[1],$stamp,$p,$ready[2])
    [Console]::SetOut($prior)
  `
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      env: { ...process.env, MT_TEST: p, MT_DEST: q }
    })
    assert.equal(fs.readFileSync(p, 'utf8'), content)
    assert.equal(fs.statSync(p).mtimeMs, 1000000000000)
    assert.deepEqual(fs.readdirSync(other), [])
    assert.deepEqual(fs.readdirSync(root), [name])
  }
)
