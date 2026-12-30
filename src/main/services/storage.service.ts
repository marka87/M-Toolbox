import { BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { statfs } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { Worker } from 'node:worker_threads'
import path from 'node:path'
import { IPC_CHANNELS } from '../../shared/channels'
import type {
  StorageState,
  StorageRow,
  StorageQuery,
  QuarantineEntry,
  MigrationPlan,
  MigrationKey,
  Destination
} from '../../shared/storage'
import { migrationApps } from '../../shared/storage'
import { DatabaseService } from './database.service'

const channel = IPC_CHANNELS.STORAGE
let worker: Worker | undefined
let state: StorageState = {}
let serial = 0
let locked = false
const pending = new Map<number, { resolve: (value: any) => void; reject: (reason: Error) => void }>()

function request<T>(action: string, data: unknown): Promise<T> {
  if (!worker) {
    const current = new Worker(path.join(__dirname, '../scripts/storage-worker.cjs'))
    worker = current
    current.on('message', (message) => {
      if (message.id) {
        const job = pending.get(message.id)
        pending.delete(message.id)
        if (message.error) job?.reject(new Error(message.error))
        else job?.resolve(message.result)
        return
      }
      if (message.hashing) {
        for (const win of BrowserWindow.getAllWindows())
          if (win.webContents.id === owner)
            win.webContents.send(channel.CHANGE, { ...state, hashing: message.hashing })
        return
      }
      if (message.prepare) {
        let ok = false
        try {
          const db = DatabaseService.getInstance()
          const entry = db.quarantineEntries().find((r) => r.id === message.prepare)
          if (
            entry?.pending &&
            /^\d+-\d+-\d+$/.test(message.identity) &&
            /^[a-zA-Z0-9+/]{43}=$/.test(message.digest) &&
            Number.isSafeInteger(message.bytes)
          ) {
            db.saveQuarantine({
              ...entry,
              identity: message.identity,
              digest: message.digest,
              bytes: message.bytes
            })
            ok = true
          }
        } catch {
          console.warn('Quarantine manifest write failed')
        }
        current.postMessage({ action: 'ack', data: { id: message.prepare, ok } })
        return
      }
      if (message.manifest) {
        try {
          const db = DatabaseService.getInstance()
          const entry = db.quarantineEntries().find((r) => r.id === message.manifest)
          if (entry && message.mode === 'quarantine' && message.ok)
            db.saveQuarantine({ ...entry, pending: false })
          else if (message.ok || (message.mode === 'quarantine' && !entry?.digest))
            db.forgetQuarantine(message.manifest)
        } catch {
          console.warn('Check pending quarantine entries')
        }
        return
      }
      state = message
      if ((state.summary && !state.summary.limited) || state.cleanup) {
        try {
          DatabaseService.getInstance().logActivity(
            'storage',
            state.summary ? 'snapshot' : 'cleanup',
            state.cleanup?.skipped || state.summary?.skipped ? 'warning' : 'success',
            JSON.stringify(state.summary ?? state.cleanup)
          )
        } catch {
          console.warn('Storage history unavailable')
        }
      }
      if (state.progress !== undefined) notify()
    })
    current.on('error', () => console.warn('Storage worker failed'))
    current.on('exit', () => {
      worker = undefined
      state = {}
      for (const job of pending.values()) job.reject(new Error('Worker stopped'))
      pending.clear()
    })
  }
  const id = ++serial
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    worker!.postMessage({ id, action, data })
  })
}

function notify() {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && win.webContents.id === owner) win.webContents.send(channel.CHANGE, state)
  }
}
let timer: NodeJS.Timeout | undefined
function schedule(hours: number) {
  if (timer) clearInterval(timer)
  if (![1, 6, 24].includes(hours)) return
  // Only sample volumes previously selected through the native picker.
  timer = setInterval(async () => {
    try {
      const db = DatabaseService.getInstance()
      const disks = new Set<string>()
      for (const row of db.getActivity('storage', 'snapshot', 90)) {
        const drive = JSON.parse(row.details!).root.slice(0, 3)
        if (/^[a-z]:\\$/i.test(drive)) disks.add(drive)
      }
      const samples = []
      for (const root of disks) {
        const stat = await statfs(root).catch(() => undefined)
        if (stat)
          samples.push({
            root,
            time: Date.now(),
            total: stat.blocks * stat.bsize,
            free: stat.bavail * stat.bsize
          })
      }
      if (samples.length) db.logActivity('storage', 'capacity', 'success', JSON.stringify(samples))
    } catch {
      console.warn('Storage sampling unavailable')
    }
  }, hours * 3600000)
  timer.unref()
}
function intervalHours() {
  return Number(DatabaseService.getInstance().getActivity('storage', 'interval', 1)[0]?.details) || 0
}
let reviewed: string | undefined
let migrationPreview: { row: number; folder: string; variable: MigrationKey } | undefined
// Retain the activity key used for pip in 2.9.2.
function migrationLog(variable: MigrationKey) {
  return variable === 'PIP_CACHE_DIR' ? 'pip' : 'migration-' + variable
}
function lastMigration(variable: MigrationKey): MigrationPlan | undefined {
  const data = DatabaseService.getInstance().getActivity('storage', migrationLog(variable), 1)[0]?.details
  return data ? { ...JSON.parse(data), variable } : undefined
}
function saveMigration(plan: MigrationPlan) {
  DatabaseService.getInstance().logActivity(
    'storage',
    migrationLog(plan.variable),
    ['pending', 'releasing'].includes(plan.status) ? 'warning' : 'success',
    JSON.stringify(plan)
  )
}
async function migrate(win: BrowserWindow, variable: MigrationKey, mode: string, row: number, de: boolean) {
  if (typeof variable !== 'string' || !Object.hasOwn(migrationApps, variable)) throw Error('Invalid variable')
  let plan = lastMigration(variable)
  const app = migrationApps[variable]
  if (variable === 'lmStudio' && mode !== 'copy') throw Error('changed')
  if (['OLLAMA_MODELS', 'HF_HUB_CACHE'].includes(variable) && !['copy', 'rollback'].includes(mode))
    throw Error('changed')
  let message: string, detail: string
  if (mode === 'review' && plan?.status === 'active') {
    reviewed = undefined
    const paths = await request<string[]>('migrate', { mode, plan })
    reviewed = variable + plan.signature
    return paths
  }
  if (mode === 'copy') {
    if (
      !migrationPreview ||
      migrationPreview.variable !== variable ||
      migrationPreview.row !== row ||
      (plan && plan.status !== 'rolledBack' && variable !== 'lmStudio')
    )
      throw Error('changed')
    const source = await request<StorageRow>('location', row)
    plan = {
      variable,
      row,
      source: source.path,
      folder: migrationPreview.folder,
      files: source.files,
      size: source.size,
      status: 'pending',
      signature: '',
      eligible: 0,
      reclaim: 0
    }
    message = de
      ? app + ' kopieren und ' + variable + ' für dein Benutzerkonto setzen?'
      : 'Copy ' + app + ' and set ' + variable + ' for your user account?'
    detail = de
      ? 'Nur ein privates Ziel verwenden. Einstellungen, Zugangsdaten und Programme können enthalten sein. Originale und PATH bleiben erhalten. Neue Terminals und IDEs öffnen.'
      : 'Use a private destination. Settings, credentials and executable files may be included. Originals and PATH are retained. Restart terminals and IDEs.'
    if (variable === 'lmStudio') {
      message = de ? 'LM Studio-Modelle kopieren und prüfen?' : 'Copy and verify LM Studio models?'
      detail = de
        ? 'Der Originalordner bleibt erhalten. Wähle anschließend das geprüfte Ziel in LM Studio unter „My Models“.'
        : 'Originals are retained. Select the verified destination in LM Studio under My Models.'
    }
    if (variable === 'HF_HUB_CACHE')
      detail = de
        ? 'Der Hub-Cache kann Modelle, Datensätze und Spaces enthalten. Die Originale und der Anmeldetoken im übergeordneten Ordner bleiben erhalten.'
        : 'The Hub cache may contain models, datasets and Spaces. Originals and the login token in the parent folder are retained.'
    if (variable === 'OLLAMA_MODELS')
      detail = de
        ? 'Ollama vollständig beenden und nach der Umstellung neu starten. Alle Originalmodelle bleiben erhalten.'
        : 'Quit Ollama before switching and restart it afterwards. All original models are retained.'
    if (variable === 'CARGO_HOME')
      detail += de
        ? ' Cargo nutzt künftig den neuen bin-Ordner für Installationen. Den alten bin-Ordner behalten und PATH prüfen.'
        : 'Cargo will install into the new bin folder. Keep the old bin folder and check PATH.'
  } else if (mode === 'rollback' && plan && plan.status !== 'rolledBack') {
    message = de ? variable + ' entfernen?' : 'Remove ' + variable + '?'
    detail = de
      ? 'Beide Ordner bleiben erhalten. Änderungen am Ziel werden nicht zurückkopiert. Downloads können erneut nötig sein.'
      : 'Both folders are retained. Changes at the destination are not copied back. Downloads may be needed again.'
  } else if (
    mode === 'release' &&
    plan?.status === 'active' &&
    plan.eligible > 0 &&
    reviewed === variable + plan.signature
  ) {
    message = de
      ? app + ' · Verifizierte Downloads am alten Speicherort endgültig löschen?'
      : app + ' · Permanently remove verified downloads at the old location?'
    detail =
      (de
        ? 'Nur die angezeigten Quelldateien. Kein Papierkorb. Ein Rollback stellt die Pfadeinstellung wieder her.'
        : 'Only the listed source files. No Recycle Bin. Rollback restores the path setting.') +
      '\n' +
      plan.eligible +
      ' · ≤ ' +
      plan.reclaim +
      ' B'
  } else throw Error('changed')
  const answer = await dialog.showMessageBox(win, {
    type: 'warning',
    message,
    detail:
      plan.source +
      ' → ' +
      plan.folder +
      '\n' +
      (mode === 'release' ? plan.eligible : plan.files) +
      ' ' +
      (de ? 'Dateien' : 'files') +
      ' · ' +
      (mode === 'release' ? plan.reclaim : plan.size) +
      ' B\n\n' +
      detail,
    buttons: [
      de ? 'Abbrechen' : 'Cancel',
      mode === 'release' ? (de ? 'Endgültig löschen' : 'Delete permanently') : de ? 'Bestätigen' : 'Confirm'
    ],
    defaultId: 0,
    cancelId: 0
  })
  if (answer.response !== 1) return
  migrationPreview = undefined
  reviewed = undefined
  if (mode === 'copy') {
    const verified = await request<Pick<MigrationPlan, 'signature' | 'eligible' | 'reclaim'>>('migrate', {
      mode,
      plan
    })
    plan = { ...plan, ...verified }
    // Keep rollback available if the app stops between setting the variable and logging success.
    if (variable !== 'lmStudio') saveMigration(plan)
    await request('migrate', { mode: 'verify', plan })
    saveMigration({ ...plan, status: variable === 'lmStudio' ? 'copied' : 'active' })
  } else {
    if (mode === 'release') saveMigration({ ...plan, status: 'releasing' })
    await request('migrate', { mode, plan })
    saveMigration({ ...plan, status: mode === 'rollback' ? 'rolledBack' : 'released' })
  }
}
let owner = -1
export function registerStorage(win: BrowserWindow) {
  owner = win.webContents.id
  try {
    schedule(intervalHours())
  } catch {
    console.warn('Storage sampling unavailable')
  }
  win.once('closed', () => {
    if (timer) clearInterval(timer)
    worker?.postMessage({ action: 'cancel' })
  })
  ipcMain.handle(channel.REQUEST, async (e, op: string, arg: unknown, de: boolean) => {
    if (e.sender.id !== owner || e.senderFrame !== e.sender.mainFrame) throw Error('Forbidden')
    if (op === 'state') return state
    if (op === 'migrations')
      return (Object.keys(migrationApps) as MigrationKey[]).map(lastMigration).filter(Boolean)
    if (op === 'cancel') {
      worker?.postMessage({ action: 'cancel' })
      return
    }
    if (op === 'entries') return DatabaseService.getInstance().quarantineEntries()
    if (op === 'interval') {
      if (typeof arg !== 'number' || ![0, 1, 6, 24].includes(arg)) throw Error('Invalid interval')
      DatabaseService.getInstance().logActivity('storage', 'interval', 'success', String(arg))
      schedule(arg)
      return
    }
    if (op === 'history') {
      const read = (key: string) =>
        DatabaseService.getInstance()
          .getActivity('storage', key, 90)
          .map((row) => JSON.parse(row.details!))
      return {
        snapshots: read('snapshot'),
        logs: read('cleanup'),
        capacity: read('capacity').flat(),
        hours: intervalHours()
      }
    }
    if (locked) throw Error('Busy')
    if (op === 'query') {
      const q = arg as StorageQuery
      if (
        !q ||
        !['tree', 'files', 'folders', 'extensions', 'deep', 'move', 'duplicates'].includes(q.view) ||
        !['bytes', 'size', 'name', 'date', 'files'].includes(q.sort) ||
        typeof q.search !== 'string' ||
        q.search.length > 512 ||
        !Array.isArray(q.expanded) ||
        q.expanded.length > 1024 ||
        !q.expanded.every(Number.isSafeInteger) ||
        !Number.isSafeInteger(q.folder) ||
        !Number.isSafeInteger(q.offset) ||
        q.offset < 0 ||
        typeof q.reverse !== 'boolean'
      )
        throw Error('Invalid query')
      return request('query', q)
    }
    locked = true
    try {
      if (op === 'migrate') {
        const { variable, mode, row } = arg as { variable: MigrationKey; mode: string; row: number }
        if (!Number.isInteger(row) || typeof de !== 'boolean') throw Error('Invalid request')
        return await migrate(win, variable, mode, row, de)
      } else if (op === 'duplicates') {
        const answer = await dialog.showMessageBox(win, {
          type: 'question',
          buttons: de ? ['Abbrechen', 'Vergleichen'] : ['Cancel', 'Compare'],
          defaultId: 0,
          cancelId: 0,
          message: de
            ? 'Lokale Medien und PDF-Dateien im Benutzerprofil vollständig lesen und vergleichen?'
            : 'Read and compare local media and PDF files in the user profile?',
          detail: de
            ? 'Nur Standardordner. Kein automatisches Löschen.'
            : 'Standard folders only. No automatic deletion.'
        })
        if (answer.response === 1) return await request('duplicates', null)
      } else if (op === 'destination' && Number.isInteger(arg)) {
        const choice = await dialog.showOpenDialog(win, { properties: ['openDirectory'] })
        migrationPreview = undefined
        if (!choice.canceled) {
          const check = await request<Destination>('destination', { id: arg, folder: choice.filePaths[0] })
          if (check.migration && !check.occupied && !check.running.length)
            migrationPreview = { variable: check.migration, row: Number(arg), folder: check.folder }
          return check
        }
      } else if (op === 'location') {
        const row = await request<StorageRow>('location', arg)
        shell.showItemInFolder(row.path)
      } else if (op === 'ai') {
        migrationPreview = undefined
        await request('ai', null)
      } else if (op === 'scan') {
        let root: string
        if (arg === undefined) {
          const choice = await dialog.showOpenDialog(win, { properties: ['openDirectory'] })
          if (choice.canceled) return
          root = choice.filePaths[0]
        } else {
          const row = await request<StorageRow>('location', arg)
          if (!row.dir) throw Error('Directory required')
          root = row.path
        }
        if (!/^[a-z]:\\/i.test(root) || path.normalize(root) !== root || /[:\r\n\t]/.test(root.slice(2)))
          throw Error('Invalid path')
        migrationPreview = undefined
        await request('scan', root)
      } else if (op === 'recover') {
        const { id, restore } = arg as { id: string; restore: boolean }
        const entry = DatabaseService.getInstance()
          .quarantineEntries()
          .find((r) => r.id === id)
        if (!entry || typeof restore !== 'boolean') throw Error('Invalid manifest')
        const mode = restore ? 'restore' : 'purge'
        const answer = await dialog.showMessageBox(win, {
          type: 'warning',
          cancelId: 0,
          defaultId: 0,
          buttons: de
            ? ['Abbrechen', restore ? 'Wiederherstellen' : 'Endgültig löschen']
            : ['Cancel', restore ? 'Restore' : 'Delete permanently'],
          message: entry.stored,
          detail: restore ? '→ ' + entry.original : de ? 'Keine Wiederherstellung.' : 'No recovery.'
        })
        if (answer.response === 1) await request('clean', { mode, entries: [entry] })
      } else if (op === 'clean' || op === 'quarantine') {
        const rows = await request<(StorageRow & { identity: string; stamp: string })[]>('preview', arg)
        let entries: QuarantineEntry[] | undefined
        let cross = false
        if (op === 'quarantine') {
          const choice = await dialog.showOpenDialog(win, {
            properties: ['openDirectory'],
            title: de
              ? 'Privater Ordner · möglichst auf anderem NTFS-Laufwerk'
              : 'Private folder · preferably on another NTFS drive'
          })
          if (choice.canceled) return
          const folder = choice.filePaths[0]
          const key = folder.toLowerCase()
          const blocked = [
            process.env.SystemRoot,
            process.env.ProgramFiles,
            process.env['ProgramFiles(x86)'],
            process.env.ProgramData
          ]
          if (blocked.some((p) => p && (key === p.toLowerCase() || key.startsWith(p.toLowerCase() + '\\'))))
            throw Error(de ? 'Privaten Ordner auswählen' : 'Choose a private folder')
          if (!/^[a-z]:\\/i.test(folder) || folder.length <= 3 || path.normalize(folder) !== folder)
            throw Error(de ? 'Lokalen Ordner auswählen' : 'Choose a local folder')
          cross = folder.slice(0, 3).toLowerCase() !== rows[0].path.slice(0, 3).toLowerCase()
          if (cross) {
            const disk = await statfs(folder.slice(0, 3))
            if (disk.bavail * disk.bsize < rows.reduce((total, row) => total + row.size, 0))
              throw Error(de ? 'Zu wenig freier Speicher' : 'Insufficient free space')
          }
          entries = rows.map((r) => {
            const id = randomUUID()
            return {
              id,
              original: r.path,
              stored: path.join(folder, id + '.mtq'),
              identity: r.identity,
              stamp: r.stamp,
              bytes: r.bytes,
              time: Date.now(),
              pending: true
            }
          })
        }
        const result = await dialog.showMessageBox(win, {
          type: 'warning',
          defaultId: 0,
          cancelId: 0,
          buttons: de
            ? ['Abbrechen', entries ? 'Quarantäne' : 'Endgültig löschen']
            : ['Cancel', entries ? 'Quarantine' : 'Delete permanently'],
          message:
            'npm · ' +
            rows.length +
            ' ' +
            (de ? 'Dateien' : 'files') +
            ' · ≤ ' +
            rows.reduce((s, r) => s + r.bytes, 0) +
            ' B',
          detail: entries
            ? (cross
                ? de
                  ? 'Kopie auf NTFS mit SHA-256-Prüfung. Rückgabe über den Verlauf. Nicht unterstützte Dateien werden übersprungen.\n'
                  : 'NTFS copy with SHA-256 verification. Restore from History. Unsupported files are skipped.\n'
                : de
                  ? 'Kein Platzgewinn. Rückgabe über den Verlauf. '
                  : 'No space reclaimed. Restore from History. ') +
              entries.map((r) => r.original + ' → ' + r.stored).join('\n')
            : (de
                ? 'Geringes Risiko. Diagnoseprotokolle gehen endgültig verloren. Keine Wiederherstellung.'
                : 'Low risk. Diagnostic logs will be permanently lost. No recovery.') +
              '\n\n' +
              rows.map((r) => r.path).join('\n')
        })
        if (result.response === 1) {
          entries?.forEach((entry) => DatabaseService.getInstance().saveQuarantine(entry))
          await request('clean', { ids: arg, entries, mode: op })
        }
      } else throw Error('Invalid operation')
    } finally {
      locked = false
      if (state.progress !== undefined) state = {}
      if (op !== 'location' && op !== 'destination') notify()
    }
  })
}
