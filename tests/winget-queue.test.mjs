import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'

// Load the real SoftwareService (not a copy); its PowerShell import is transpiled next to it
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mtb-winget-'))
for (const file of ['services/powershell.service', 'services/software.service', 'utils/ps-safe']) {
  const source = fs.readFileSync(new URL(`../src/main/${file}.ts`, import.meta.url), 'utf8')
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
  fs.writeFileSync(
    path.join(dir, `${path.basename(file)}.mjs`),
    js.replace("'./powershell.service'", "'./powershell.service.mjs'").replace("'../utils/ps-safe'", "'./ps-safe.mjs'")
  )
}
const { SoftwareService } = await import(pathToFileURL(path.join(dir, 'software.service.mjs')))

// winget fails when several instances run at once, so the service must never overlap them
function fakePowerShell() {
  const calls = []
  let running = 0
  let maxRunning = 0
  return {
    calls,
    get maxRunning() { return maxRunning },
    executeCommand: async (command) => {
      calls.push(command)
      maxRunning = Math.max(maxRunning, ++running)
      await new Promise((r) => setTimeout(r, 20))
      running--
      return { stdout: '', stderr: '', exitCode: 0 }
    },
    streamCommand: (command, _onData, _onError, onExit) => {
      calls.push(command)
      maxRunning = Math.max(maxRunning, ++running)
      setTimeout(() => { running--; onExit(0) }, 20)
      return { kill: () => {} }
    }
  }
}

describe('Software Center: winget calls run one at a time', () => {
  test('page load (catalog + installed + updates at once) runs winget list and upgrade once each, never in parallel', async () => {
    const s = SoftwareService.getInstance()
    const ps = fakePowerShell()
    s.ps = ps
    await Promise.all([s.getCatalog(), s.getInstalledPackages(), s.getAvailableUpdates()])
    assert.equal(ps.maxRunning, 1)
    assert.equal(ps.calls.filter((c) => c.startsWith('winget list')).length, 1)
    assert.equal(ps.calls.filter((c) => c.startsWith('winget upgrade')).length, 1)
  })

  test('installs wait for running reads and for each other', async () => {
    const s = SoftwareService.getInstance()
    const ps = fakePowerShell()
    s.ps = ps
    await Promise.all([
      s.installPackage('A.A', () => {}),
      s.getInstalledPackages(),
      s.installPackage('B.B', () => {})
    ])
    assert.equal(ps.maxRunning, 1)
    assert.equal(ps.calls.length, 3)
  })

  test('package ids from backup files cannot inject PowerShell code', async () => {
    const s = SoftwareService.getInstance()
    const ps = fakePowerShell()
    s.ps = ps
    // $(...) is refused by isSafePsArg (next tests); single quotes pass it and must stay plain text
    await s.installPackage("x'; calc; '’", () => {})
    assert.ok(ps.calls[0].startsWith("winget install --id 'x''; calc; ''’’' "), ps.calls[0])
  })

  test('a failed winget call does not block the next one', async () => {
    const s = SoftwareService.getInstance()
    const ps = fakePowerShell()
    ps.executeCommand = async () => { throw new Error('timeout') }
    s.ps = ps
    assert.deepEqual(await s.getInstalledPackages(), [])
    ps.executeCommand = async () => ({ stdout: '', stderr: '', exitCode: 0 })
    assert.deepEqual(await s.getAvailableUpdates(), [])
  })

  test('package ids that would change the PowerShell command are refused and never run', async () => {
    const s = SoftwareService.getInstance()
    const ps = fakePowerShell()
    s.ps = ps
    for (const id of ['x"; Start-Process calc; "', 'a$(calc)', 'a`b', 'a\nb', 'a“; calc']) {
      assert.equal((await s.installPackage(id, () => {})).success, false, id)
    }
    assert.equal((await s.uninstallPackage('ARP\\Machine\\X64\\{1234}', () => {})).success, true)
    assert.equal(ps.calls.length, 1)
  })
})
