import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import rules from '../src/main/scripts/storage-rules.cjs'

test('AI shortcut stays inside the profile and ignores arbitrary overrides', () => {
  const env = {
    USERPROFILE: 'C:\\Profile',
    APPDATA: 'D:\\Roaming',
    LOCALAPPDATA: 'C:\\Profile\\Local',
    HF_HOME: 'D:\\hub-home',
    CODEX_HOME: 'D:\\custom',
    OLLAMA_MODELS: 'D:\\models'
  }
  const roots = rules.aiRoots(env)
  assert.ok(roots.length > 4 && roots.every((p) => p.startsWith('C:\\Profile\\')))
  assert.ok(!roots.some((p) => roots.some((q) => p.startsWith(q + '\\'))))
  const db = rules.catalog(env)
  assert.equal(db.get('d:\\custom').app, 'Codex')
  assert.equal(db.get('d:\\models').app, 'Ollama')
  assert.equal(db.get('d:\\hub-home\\hub').tool, 'HF_HUB_CACHE')
  assert.ok(!db.get('d:\\hub-home').target)
})

test(
  'AI scan, classification, verified model copies and isolated setting changes',
  { skip: process.platform !== 'win32', timeout: 150000 },
  async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-ai-'))
    const targets = fs.mkdtempSync(path.resolve('mt-ai-target-'))
    t.after(() => {
      fs.rmSync(root, { recursive: true, force: true })
      fs.rmSync(targets, { recursive: true, force: true })
    })
    const scripts = path.join(root, 'scripts')
    fs.cpSync('src/main/scripts', scripts, { recursive: true })
    const ps = path.join(scripts, 'StorageMigration.ps1')
    const isolated = fs.readFileSync(ps, 'utf8').replace("$scope = 'User'", "$scope = 'Process'")
    assert.ok(isolated.includes("$scope = 'Process'") && !isolated.includes("'User'"))
    fs.writeFileSync(ps, isolated)
    const env = {
      ...process.env,
      LOCALAPPDATA: path.join(root, 'Local'),
      APPDATA: path.join(root, 'Roaming'),
      USERPROFILE: root
    }
    for (const key of Object.keys(env))
      if (
        /^(HF_|OLLAMA_|CODEX_HOME|CLAUDE_CONFIG_DIR|XDG_CACHE_HOME|HUGGINGFACE_|TRANSFORMERS_CACHE)/i.test(
          key
        )
      )
        delete env[key]
    const fixtures = {
      '.codex/auth.json': 'auth',
      '.codex/config.toml': 'settings',
      '.codex/sessions/records.jsonl': 'chats',
      '.codex/.sandbox-secrets/item': 'auth',
      '.codex/.sandbox/data.vhdx': 'disk',
      '.claude/projects/demo/work.jsonl': 'protected',
      '.claude/.credentials.json': 'auth',
      'Roaming/Claude/local-agent-mode-sessions/a': 'chats',
      'Roaming/Claude/vm_bundles/claudevm.bundle/disk.vhdx': 'disk',
      'Roaming/Claude/Cache/a': 'cache',
      'Roaming/Claude/logs/log.txt': 'logs',
      '.cache/huggingface/token': 'auth',
      '.cache/huggingface/hub/models--demo--test/snapshots/main/test.safetensors': 'model',
      '.ollama/id_ed25519': 'auth',
      '.ollama/models/blobs/sha256-example': 'model',
      '.lmstudio/extensions/backends/test/runtime.dll': 'runtime',
      '.lmstudio/.internal/prompt-cache/a': 'protected',
      '.lmstudio/models/user/model/local.gguf': 'model'
    }
    for (const file of [...Object.keys(fixtures), 'unrelated/skip.txt']) {
      const p = path.join(root, file)
      fs.mkdirSync(path.dirname(p), { recursive: true })
      fs.writeFileSync(p, 'fixture')
    }
    const link = path.join(root, '.codex', 'junction')
    fs.symlinkSync(root, link, 'junction')
    const worker = new Worker(path.join(scripts, 'storage-worker.cjs'), { env })
    t.after(() => worker.terminate())
    let next = 0,
      summary
    worker.on('message', (m) => {
      if (m.summary) summary = m.summary
    })
    const call = (action, data) =>
      new Promise((resolve, reject) => {
        const id = ++next
        const receive = (m) => {
          if (m.id !== id) return
          worker.off('message', receive)
          m.error ? reject(Error(m.error)) : resolve(m.result)
        }
        worker.on('message', receive)
        worker.postMessage({ id, action, data })
      })
    const query = async (view) =>
      (await call('query', { view, sort: 'name', offset: 0, folder: 0, search: '' })).items
    await call('ai')
    assert.equal(summary.files, Object.keys(fixtures).length)
    assert.equal(summary.skipped, 1)
    assert.equal(summary.ai, true)
    await assert.rejects(call('location', 0))
    const files = await query('files')
    for (const [name, kind] of Object.entries(fixtures)) {
      const row = files.find((r) => r.path === path.join(root, name))
      assert.equal(row?.kind, kind, name)
      assert.ok(row.app, name)
    }
    const moves = await query('move')
    assert.equal(moves.length, 3)
    const plans = []
    for (const row of moves) {
      const folder = path.join(targets, row.app)
      fs.mkdirSync(folder)
      const check = await call('destination', { id: row.id, folder })
      const variable = check.migration
      assert.ok(['lmStudio', 'HF_HUB_CACHE', 'OLLAMA_MODELS'].includes(variable))
      const plan = {
        variable,
        source: row.path,
        folder: check.folder,
        row: row.id,
        files: row.files,
        size: row.size
      }
      const run = (mode) => call('migrate', { mode, plan })
      if (variable === 'HF_HUB_CACHE') {
        const token = path.join(row.path, 'token')
        fs.writeFileSync(token, 'must not copy')
        await assert.rejects(run('copy'))
        fs.unlinkSync(token)
        assert.ok(!fs.existsSync(plan.folder))
      }
      Object.assign(plan, await run('copy'))
      assert.equal(plan.eligible, 0)
      const names = fs.readdirSync(plan.folder, { recursive: true })
      assert.ok(!names.some((n) => /token|id_ed25519|credentials/.test(n)))
      plans.push({ run, plan })
    }
    for (const { run, plan } of plans) {
      await run('verify')
      await assert.rejects(run('review'))
      await assert.rejects(run('release'))
      if (plan.variable === 'lmStudio') await assert.rejects(run('rollback'))
      else await run('rollback')
      assert.ok(fs.existsSync(plan.folder))
      assert.ok(fs.existsSync(plan.source))
    }
  }
)
