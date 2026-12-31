import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { transformSync } from 'esbuild'

const require = createRequire(import.meta.url)
const { code } = transformSync(readFileSync('src/main/services/battery.service.ts', 'utf8'), {
  loader: 'ts', format: 'cjs'
})

function fixture(disabled, design = 0) {
  const files = new Map()
  const shell = { openPath: async () => '' }
  const mocks = {
    electron: { shell },
    './powershell-worker.service': {},
    './powershell.service': { powershellService: { runPowerShell: async () => JSON.stringify({ Full: 68450, Design: design }) } },
    '../utils/exec': {
      async execFileAsync(_, args) {
        if (disabled) throw new Error('0x422')
        files.set(args[2], args.includes('/xml')
          ? '<Battery><DesignCapacity>50000</DesignCapacity><FullChargeCapacity>40000</FullChargeCapacity></Battery>'
          : 'Windows')
      }
    },
    fs: { promises: {
      readFile: async path => files.get(path),
      unlink: async path => files.delete(path),
      stat: async path => ({ size: files.get(path).length }),
      writeFile: async (path, text) => files.set(path, text)
    } }
  }
  const mod = {}
  new Function('module', 'require', code)(mod, id => mocks[id] ?? require(id))
  return { service: mod.exports.batteryService, files, shell }
}

test('0x422 preserves WMI capacity and leaves missing health unknown', async () => {
  const { service, files } = fixture(true)
  const data = await service.getStaticBatteryData()
  assert.equal(data.fullChargeCapacityMWh, 68450)
  assert.equal(data.healthPercent, null)
  assert.equal(data.healthRating, null)
  assert.equal(data.wearLevelPercent, null)
  service.getBatteryInfo = async () => ({ ...data, hasBattery: true, chargePercent: 55 })
  const result = await service.generateHtmlReport()
  assert.ok(result.success && result.snapshot && result.serviceDisabled)
  assert.match(files.get(result.filePath), /68450 mWh/)
  assert.doesNotMatch(files.get(result.filePath), /100 %|undefined|NaN/)
})

test('native report takes priority and shell errors are reported', async () => {
  const { service, files, shell } = fixture(false)
  assert.equal((await service.getStaticBatteryData()).healthPercent, 80)
  const result = await service.generateHtmlReport()
  assert.ok(result.success && !result.snapshot)
  assert.equal(files.get(result.filePath), 'Windows')
  shell.openPath = async () => 'No browser'
  assert.equal((await service.generateHtmlReport()).success, false)
})

test('WinRT capacity pair restores health when powercfg fails', async () => {
  const { service, files } = fixture(true, 83000)
  const data = await service.getStaticBatteryData()
  assert.equal(data.healthPercent, 82.5)
  assert.equal(data.wearLevelPercent, 17.5)
  service.getBatteryInfo = async () => ({ ...data, hasBattery: true, chargePercent: 53 })
  const result = await service.generateHtmlReport()
  assert.match(files.get(result.filePath), /82.5 %/)
})
