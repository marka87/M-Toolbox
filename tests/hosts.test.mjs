import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import ts from 'typescript'

// Load the real helper (not a copy), so the test breaks when the helper does
const source = fs.readFileSync(new URL('../src/main/utils/hosts.ts', import.meta.url), 'utf8')
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
const { parseHostsLine, mergeHostsContent } = await import(`data:text/javascript,${encodeURIComponent(js)}`)

const ORIGINAL = [
  '# Copyright (c) 1993-2009 Microsoft Corp.',
  '#',
  '# This is a sample HOSTS file used by Microsoft TCP/IP for Windows.',
  '127.0.0.1 a.local b.local',
  '10.0.0.1\tnas  # home',
  '# 10.0.0.2 old.local',
  '# Added by Docker Desktop',
  '192.168.1.5 host.docker.internal',
  ''
].join('\r\n')

// Same numbering as AdvancedService.getHostsFile
function readEntries(text) {
  let i = 0
  return text.split(/\r?\n/).map(parseHostsLine).filter(Boolean).map((e) => ({ id: `entry_${i++}`, ...e }))
}

describe('Hosts editor: saving keeps what the editor does not show', () => {
  test('saving unchanged entries gives back the exact file', () => {
    assert.equal(mergeHostsContent(ORIGINAL, readEntries(ORIGINAL)), ORIGINAL)
  })

  test('lines with several hosts and comments survive a toggle; only the edited line changes', () => {
    const entries = readEntries(ORIGINAL).map((e) => (e.host === 'nas' ? { ...e, isEnabled: false } : e))
    const out = mergeHostsContent(ORIGINAL, entries).split('\r\n')
    assert.ok(out.includes('127.0.0.1 a.local b.local'))
    assert.ok(out.includes('# Added by Docker Desktop'))
    assert.ok(out.includes('192.168.1.5 host.docker.internal'))
    assert.ok(out.some((l) => /^# 10\.0\.0\.1\s+nas  # home$/.test(l)))
    assert.equal(out.length, ORIGINAL.split('\r\n').length)
  })

  test('deleted entries are removed, new ones are added at the end', () => {
    const entries = readEntries(ORIGINAL).filter((e) => e.host !== 'old.local')
    entries.push({ id: 'entry_1700000000000', ip: '1.2.3.4', host: 'new.local', isEnabled: true })
    const out = mergeHostsContent(ORIGINAL, entries).split('\r\n')
    assert.ok(!out.some((l) => l.includes('old.local')))
    assert.match(out[out.length - 2], /^1\.2\.3\.4\s+new\.local$/)
  })
})
