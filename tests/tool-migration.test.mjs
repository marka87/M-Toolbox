import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { Worker } from 'node:worker_threads'

const payload = 'isolated archive'
const digest = (algorithm) => createHash(algorithm).update(payload).digest('hex')
const npm = digest('sha512')
const index = 'index.crates.io-1949cf8c6b5b557f'
const cases = [
  [
    'GRADLE_USER_HOME',
    '.gradle',
    'Gradle',
    'caches/modules-2/files-2.1/org.test/item/1.0/' + digest('sha1') + '/item.jar',
    'gradle.properties'
  ],
  ['CARGO_HOME', '.cargo', 'Cargo', 'registry/cache/' + index + '/fixture-1.0.0.crate', 'credentials.toml'],
  ['RUSTUP_HOME', '.rustup', 'Rustup', 'downloads/' + digest('sha256'), 'settings.toml'],
  [
    'NPM_CONFIG_CACHE',
    'npm-cache',
    'npm',
    '_cacache/content-v2/sha512/' + npm.slice(0, 2) + '/' + npm.slice(2, 4) + '/' + npm.slice(4),
    '_logs/notes.log'
  ]
]
test(
  'tool homes use independent migration, verification, release and rollback',
  {
    skip: process.platform !== 'win32',
    timeout: 180000
  },
  async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-tools-'))
    const targets = fs.mkdtempSync(path.resolve('mt-tool-targets-'))
    t.after(() => {
      fs.rmSync(root, { recursive: true, force: true })
      fs.rmSync(targets, { recursive: true, force: true })
    })
    const scripts = path.join(root, 'scripts')
    fs.cpSync('src/main/scripts', scripts, { recursive: true })
    const ps = path.join(scripts, 'StorageMigration.ps1')
    // Only process-local variables. Simulate idle npm while the test runner itself runs under npm.
    const isolated = fs
      .readFileSync(ps, 'utf8')
      .replace("$scope = 'User'", "$scope = 'Process'")
      .replace("$reason='files'", '$reason=$$_.Exception.GetBaseException().Message')
      .replace("if ($key -eq 'NPM_CONFIG_CACHE') {", 'if ($false) {')
    assert.ok(isolated.includes("$scope = 'Process'") && !isolated.includes("'User'"))
    fs.writeFileSync(ps, isolated)
    const env = { ...process.env, LOCALAPPDATA: root, USERPROFILE: root }
    for (const key of Object.keys(env))
      if (/^(npm_config_|cargo_home|rustup_home|gradle_user_home)/i.test(key)) delete env[key]
    const write = (file, contents) => {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, contents)
    }
    for (const [, name, , archive, protectedFile] of cases) {
      write(path.join(root, name, archive), payload)
      write(path.join(root, name, protectedFile), 'keep')
    }
    write(
      path.join(root, '.cargo', 'registry', 'index', index, '.cache', 'fi', 'xt', 'fixture'),
      JSON.stringify({ name: 'fixture', vers: '1.0.0', cksum: digest('sha256') })
    )
    fs.mkdirSync(path.join(root, '.gradle', 'native'))
    const exe = path.join(root, '.cargo', 'bin', 'rustup.exe')
    write(exe, 'proxy')
    fs.linkSync(exe, path.join(root, '.cargo', 'bin', 'cargo.exe'))
    const long = path.join('toolchains', 'stable', 'x'.repeat(135), 'y'.repeat(136), 'readme')
    write(path.join(root, '.rustup', long), 'long path')
    fs.mkdirSync(path.join(root, '.rustup', 'tmp'))
    write(path.join(root, '.rustup', 'downloads', '0'.repeat(64)), 'unexpected')
    const worker = new Worker(path.join(scripts, 'storage-worker.cjs'), { env })
    t.after(() => worker.terminate())
    let next = 0
    function call(action, data) {
      return new Promise((resolve, reject) => {
        const id = ++next
        const receive = (m) => {
          if (m.id !== id) return
          worker.off('message', receive)
          m.error ? reject(Error(m.error)) : resolve(m.result)
        }
        worker.on('message', receive)
        worker.postMessage({ id, action, data })
      })
    }
    await call('scan', root)
    const plans = []
    for (const [variable, name, app, archive, protectedFile] of cases) {
      const row = (await call('query', { view: 'move', sort: 'name', offset: 0, search: '' })).items.find(
        (r) => r.tool === variable
      )
      assert.ok(row, variable)
      if (app === 'Rustup') assert.equal(row.size, 39)
      const parent = path.join(targets, name)
      fs.mkdirSync(parent)
      const check = await call('destination', { id: row.id, folder: parent })
      assert.equal(check.migration, variable)
      assert.equal(check.folder, path.join(parent, app))
      const plan = {
        variable,
        source: row.path,
        folder: check.folder,
        row: row.id,
        files: row.files,
        size: row.size
      }
      const run = (mode) =>
        call('migrate', { mode, plan }).catch((e) => {
          throw Error(app + ' ' + mode + ': ' + e.message)
        })
      await assert.rejects(call('migrate', { mode: 'copy', plan: { ...plan, variable: 'PATH' } }))
      await assert.rejects(call('migrate', { mode: 'copy', plan: { ...plan, source: root } }))
      Object.assign(plan, await run('copy'))
      assert.equal(plan.eligible, 1, app)
      assert.equal(fs.readFileSync(path.join(plan.folder, protectedFile), 'utf8'), 'keep')
      plans.push({ plan, run, archive, protectedFile })
    }
    for (const { run } of plans) await run('verify')
    for (const { plan, run, archive, protectedFile } of plans) {
      await assert.rejects(run('release'), /changed/)
      assert.deepEqual(await run('review'), [path.normalize(archive)])
      await run('release')
      assert.ok(!fs.existsSync(path.join(plan.source, archive)))
      assert.equal(fs.readFileSync(path.join(plan.folder, archive), 'utf8'), payload)
      assert.equal(fs.readFileSync(path.join(plan.source, protectedFile), 'utf8'), 'keep')
      await run('rollback')
    }
    assert.equal(fs.readFileSync(path.join(plans[2].plan.folder, long), 'utf8'), 'long path')
    assert.ok(fs.statSync(path.join(plans[2].plan.folder, 'tmp')).isDirectory())
    assert.equal(
      fs.readFileSync(path.join(root, '.rustup', 'downloads', '0'.repeat(64)), 'utf8'),
      'unexpected'
    )
    assert.equal(fs.readFileSync(path.join(plans[1].plan.folder, 'bin', 'cargo.exe'), 'utf8'), 'proxy')
  }
)
