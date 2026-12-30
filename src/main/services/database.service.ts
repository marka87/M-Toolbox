import Database from 'better-sqlite3'
import path from 'node:path'
import fs from 'node:fs'
import { app } from 'electron'

export class DatabaseService {
  private static instance: DatabaseService
  private db: Database.Database

  private constructor() {
    const userDataPath = app.getPath('userData')
    if (!fs.existsSync(userDataPath)) {
      fs.mkdirSync(userDataPath, { recursive: true })
    }

    const dbPath = path.join(userDataPath, 'mtoolbox.db')
    this.db = new Database(dbPath)
    this.db.pragma('journal_mode = WAL')
    this.initTables()
  }

  public static getInstance(): DatabaseService {
    if (!DatabaseService.instance) {
      DatabaseService.instance = new DatabaseService()
    }
    return DatabaseService.instance
  }

  private initTables(): void {
    // Activity log table (used by ReinstallService)
    this.db.prepare(`
      CREATE TABLE IF NOT EXISTS activity_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        module TEXT NOT NULL,
        action TEXT NOT NULL,
        status TEXT NOT NULL,
        details TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `).run()

    this.db.exec('CREATE TABLE IF NOT EXISTS storage_quarantine (id TEXT PRIMARY KEY, entry TEXT NOT NULL)')

    // RAM Guardian was removed: drop its leftover history from older versions
    this.db.prepare('DROP TABLE IF EXISTS ram_history').run()
  }

  public logActivity(module: string, action: string, status: 'success' | 'warning' | 'error', details?: string): void {
    this.db.prepare(`
      INSERT INTO activity_log (module, action, status, details) 
      VALUES (?, ?, ?, ?)
    `).run(module, action, status, details || null)
    if(module==='storage') {
      this.db.prepare(`DELETE FROM activity_log WHERE module='storage' AND action=? AND id NOT IN
        (SELECT id FROM activity_log WHERE module='storage' AND action=? ORDER BY id DESC LIMIT 90)`).run(action,action)
    }
  }

  public getActivity(module: string, action: string, limit = 50): Array<{ createdAt: string; status: string; details?: string }> {
    return this.db.prepare(
      'SELECT created_at as createdAt, status, details FROM activity_log WHERE module = ? AND action = ? ORDER BY id DESC LIMIT ?'
    ).all(module, action, limit) as Array<{ createdAt: string; status: string; details?: string }>
  }

  public quarantineEntries(): import('../../shared/storage').QuarantineEntry[] {
    const rows = this.db.prepare('SELECT entry FROM storage_quarantine').all() as {entry:string}[]
    return rows.map(row=>JSON.parse(row.entry))
  }

  public saveQuarantine(entry:import('../../shared/storage').QuarantineEntry) {
    this.db.prepare('INSERT OR REPLACE INTO storage_quarantine VALUES (?,?)').run(entry.id, JSON.stringify(entry))
  }

  public forgetQuarantine(id:string) {
    this.db.prepare('DELETE FROM storage_quarantine WHERE id=?').run(id)
  }

  public close(): void {
    this.db.close()
  }
}
