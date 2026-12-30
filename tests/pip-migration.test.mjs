import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Worker } from 'node:worker_threads'

test(
  'pip relocation verifies cache, refuses changes, reclaims only HTTP files and resets user path',
  { skip: process.platform !== 'win32', timeout: 90000 },
  async (t) => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-pip-'))
    const target = fs.mkdtempSync(path.resolve('mt-pip-target-'))
    t.after(() => {
      fs.rmSync(temp, { recursive: true, force: true })
      fs.rmSync(target, { recursive: true, force: true })
    })
    const scripts = path.join(temp, 'scripts')
    fs.cpSync('src/main/scripts', scripts, { recursive: true })
    // Never touch the real user's settings. The worker passes its own environment to each subprocess.
    const ps = path.join(scripts, 'StorageMigration.ps1')
    const script = fs.readFileSync(ps, 'utf8').replace("$scope = 'User'", "$scope = 'Process'")
    assert.ok(script.includes("$scope = 'Process'") && !script.includes("'User'"))
    fs.writeFileSync(ps, script)
    const source = path.join(temp, 'pip', 'Cache')
    const key = path.join('http-v2', 'a', 'b', 'c', 'd', 'e', 'abcde' + '0'.repeat(51))
    const file = path.join(source, key),
      copy = path.join(target, key)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, 'cc=4,fixture')
    fs.writeFileSync(file + '.body', 'test payload')
    fs.mkdirSync(path.join(source, 'wheels'))
    fs.writeFileSync(path.join(source, 'wheels', 'local.whl'), 'keep')
    const env = { ...process.env, LOCALAPPDATA: temp, USERPROFILE: temp }
    for (const k of Object.keys(env)) if (/^PIP_/i.test(k)) delete env[k]
    const worker = new Worker(path.join(scripts, 'storage-worker.cjs'), { env })
    t.after(() => worker.terminate())
    let serial = 0
    const call = (action, data) =>
      new Promise((resolve, reject) => {
        const id = ++serial
        const receive = (m) => {
          if (m.id !== id) return
          worker.off('message', receive)
          m.error ? reject(Error(m.error)) : resolve(m.result)
        }
        worker.on('message', receive)
        worker.postMessage({ id, action, data })
      })
    await call('scan', source)
    const row = await call('location', 0)
    const plan = {
      variable: 'PIP_CACHE_DIR',
      source,
      folder: target,
      row: 0,
      files: row.files,
      size: row.size
    }
    const run = (mode) => call('migrate', { mode, plan })
    assert.equal(row.files, 3)
    await assert.rejects(call('migrate', { mode: 'copy', plan: { ...plan, folder: source } }))
    fs.writeFileSync(path.join(target, 'exists'), 'unchanged')
    await assert.rejects(run('copy'))
    fs.unlinkSync(path.join(target, 'exists'))
    const link = path.join(source, 'http-v2', 'redirect')
    fs.symlinkSync(temp, link, 'junction')
    await assert.rejects(run('copy'))
    fs.unlinkSync(link)
    Object.assign(plan, await run('copy'))
    assert.equal(plan.eligible, 2)
    assert.equal(fs.readFileSync(copy, 'utf8'), 'cc=4,fixture')
    fs.writeFileSync(copy, 'changed')
    await assert.rejects(run('verify'))
    fs.writeFileSync(copy, 'cc=4,fixture')
    const extra = path.join(target, 'wheels', 'extra.whl')
    fs.writeFileSync(extra, 'unverified')
    await assert.rejects(run('verify'))
    fs.unlinkSync(extra)
    await run('verify')
    await assert.rejects(
      call('migrate', { mode: 'rollback', plan: { ...plan, folder: target + '-external' } })
    )
    await run('review')
    fs.writeFileSync(copy + '.body', 'mismatch')
    await assert.rejects(run('release'))
    assert.ok(fs.existsSync(file))
    fs.writeFileSync(copy + '.body', 'test payload')
    assert.deepEqual((await run('review')).sort(), [key, key + '.body'])
    await run('release')
    assert.ok(!fs.existsSync(file) && !fs.existsSync(file + '.body'))
    assert.equal(fs.readFileSync(path.join(source, 'wheels', 'local.whl'), 'utf8'), 'keep')
    await run('rollback')
    assert.equal(fs.readFileSync(copy + '.body', 'utf8'), 'test payload')
  }
)
