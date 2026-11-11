import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import { execAsync, execFileAsync } from '../utils/exec'
import { parseStartupItemId, startupApprovedHex } from '../utils/startup-approved'
import { parseHostsLine, mergeHostsContent } from '../utils/hosts'
import { powershellService } from './powershell.service'
import type {
  StartupItem,
  HostsEntry,
  HostsFileContent
} from '../../shared/types'

export class AdvancedService {
  private static instance: AdvancedService
  private hostsPath: string

  private constructor() {
    this.hostsPath = path.join(
      process.env.SystemRoot || 'C:\\Windows',
      'System32',
      'drivers',
      'etc',
      'hosts'
    )
  }

  public static getInstance(): AdvancedService {
    if (!AdvancedService.instance) {
      AdvancedService.instance = new AdvancedService()
    }
    return AdvancedService.instance
  }

  /**
   * Reads real Autostart entries from HKCU, HKLM and Startup folder.
   */
  public async getStartupItems(): Promise<StartupItem[]> {
    const psScript = `& {
      $items = @()

      # StartupApproved (also used by Task Manager): first byte odd (03, 07) = disabled
      function Test-Approved($approved, $name) {
        $v = if ($approved) { $approved.PSObject.Properties[$name] }
        if ($v -and $v.Value -is [byte[]] -and $v.Value.Length -gt 0) { return (($v.Value[0] -band 1) -eq 0) }
        return $true
      }
      $approvedBase = "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved"
      $hkcuApproved = Get-ItemProperty -Path "HKCU:\\$approvedBase\\Run" -ErrorAction SilentlyContinue
      $hklmApproved = Get-ItemProperty -Path "HKLM:\\$approvedBase\\Run" -ErrorAction SilentlyContinue
      $folderApproved = Get-ItemProperty -Path "HKCU:\\$approvedBase\\StartupFolder" -ErrorAction SilentlyContinue

      # 1. HKCU Run
      $hkcu = Get-ItemProperty -Path "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run" -ErrorAction SilentlyContinue
      if ($hkcu) {
        $hkcu.PSObject.Properties | Where-Object { $_.Name -notmatch "^PS" } | ForEach-Object {
          $items += [PSCustomObject]@{
            Id = "hkcu_" + $_.Name
            Name = $_.Name
            Command = [string]$_.Value
            Scope = "User"
            Location = "HKCU\\...\\Run"
            IsEnabled = (Test-Approved $hkcuApproved $_.Name)
          }
        }
      }

      # 2. HKLM Run
      $hklm = Get-ItemProperty -Path "HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run" -ErrorAction SilentlyContinue
      if ($hklm) {
        $hklm.PSObject.Properties | Where-Object { $_.Name -notmatch "^PS" } | ForEach-Object {
          $items += [PSCustomObject]@{
            Id = "hklm_" + $_.Name
            Name = $_.Name
            Command = [string]$_.Value
            Scope = "System"
            Location = "HKLM\\...\\Run"
            IsEnabled = (Test-Approved $hklmApproved $_.Name)
          }
        }
      }

      # 3. User Startup Folder
      $folder = [Environment]::GetFolderPath("Startup")
      if (Test-Path $folder) {
        Get-ChildItem -Path $folder -File -ErrorAction SilentlyContinue | ForEach-Object {
          $items += [PSCustomObject]@{
            Id = "folder_" + $_.Name
            Name = $_.Name
            Command = $_.FullName
            Scope = "Folder"
            Location = "Startup-Ordner"
            IsEnabled = ((-not $_.Name.EndsWith(".disabled")) -and (Test-Approved $folderApproved $_.Name))
          }
        }
      }

      $items | ConvertTo-Json -Compress
    }`

    try {
      const encoded = Buffer.from(psScript, 'utf16le').toString('base64')
      const { stdout } = await execAsync(
        `powershell.exe -NoProfile -NonInteractive -EncodedCommand ${encoded}`,
        { timeout: 10000 }
      )

      if (stdout && stdout.trim()) {
        const parsed = JSON.parse(stdout.trim())
        const list = Array.isArray(parsed) ? parsed : [parsed]
        return list.map((item: any) => ({
          id: String(item.Id),
          name: String(item.Name),
          command: String(item.Command),
          scope: item.Scope,
          location: String(item.Location),
          isEnabled: Boolean(item.IsEnabled)
        }))
      }
      return []
    } catch (err) {
      console.error('Failed to get startup items:', err)
      return []
    }
  }

  /**
   * Deletes an autostart item safely from registry or startup folder.
   */
  public async deleteStartupItem(itemId: string): Promise<{ success: boolean; message: string }> {
    const target = parseStartupItemId(itemId)
    if (!target) return { success: false, message: 'Unbekannter Autostart-Eintrag.' }

    try {
      if (target.runKey) {
        // reg.exe without a shell: names with spaces, quotes or $ are passed as-is
        await execFileAsync('reg', ['delete', target.runKey, '/v', target.name, '/f'])
      } else {
        const folder = path.join(
          process.env.APPDATA || '',
          'Microsoft',
          'Windows',
          'Start Menu',
          'Programs',
          'Startup'
        )
        const targetFile = path.join(folder, target.name)
        if (fs.existsSync(targetFile)) {
          fs.unlinkSync(targetFile)
        }
      }

      return { success: true, message: 'Autostart-Eintrag wurde erfolgreich entfernt.' }
    } catch (err: any) {
      return { success: false, message: `Fehler beim Löschen: ${err?.message || 'Unbekannt'}` }
    }
  }

  /**
   * Enables or disables an autostart item without removing it (StartupApproved, like Task Manager).
   */
  public async setStartupItemEnabled(
    itemId: string,
    enabled: boolean
  ): Promise<{ success: boolean; message: string }> {
    const target = parseStartupItemId(itemId)
    if (!target) return { success: false, message: 'Unbekannter Autostart-Eintrag.' }

    try {
      await execFileAsync('reg', [
        'add',
        target.approvedKey,
        '/v',
        target.name,
        '/t',
        'REG_BINARY',
        '/d',
        startupApprovedHex(enabled === true),
        '/f'
      ])
      return {
        success: true,
        message: enabled ? 'Autostart-Eintrag wurde aktiviert.' : 'Autostart-Eintrag wurde deaktiviert.'
      }
    } catch (err: any) {
      return { success: false, message: `Fehler beim Ändern: ${err?.message || 'Unbekannt'}` }
    }
  }

  /**
   * Reads and parses the Windows hosts file.
   */
  public async getHostsFile(): Promise<HostsFileContent> {
    try {
      if (!fs.existsSync(this.hostsPath)) {
        return { filePath: this.hostsPath, entries: [], rawContent: '' }
      }

      const rawContent = fs.readFileSync(this.hostsPath, 'utf8')
      const lines = rawContent.split(/\r?\n/)
      const entries: HostsEntry[] = []

      // Ids must match the numbering in mergeHostsContent
      let index = 0
      for (const line of lines) {
        const parsed = parseHostsLine(line)
        if (parsed) entries.push({ id: `entry_${index++}`, ...parsed, rawLine: line })
      }

      return {
        filePath: this.hostsPath,
        entries,
        rawContent
      }
    } catch (err) {
      console.error('Failed to read hosts file:', err)
      return { filePath: this.hostsPath, entries: [], rawContent: '' }
    }
  }

  /**
   * Saves updated entries to the hosts file with automatic backup.
   */
  public async saveHostsFile(entries: HostsEntry[]): Promise<{ success: boolean; message: string }> {
    const tempFile = path.join(os.tmpdir(), `m_toolbox_hosts_${Date.now()}.tmp`)
    try {
      const original = fs.existsSync(this.hostsPath) ? fs.readFileSync(this.hostsPath, 'utf8') : ''
      const newContent = mergeHostsContent(original, entries)
      // The first save keeps the original file; later saves never overwrite it
      const backupPath = `${this.hostsPath}.bak`

      try {
        if (original && !fs.existsSync(backupPath)) fs.copyFileSync(this.hostsPath, backupPath)
        fs.writeFileSync(this.hostsPath, newContent, 'utf8')
      } catch {
        // The hosts folder needs admin rights: backup and copy run together in one elevated PowerShell
        fs.writeFileSync(tempFile, newContent, 'utf8')
        const q = (p: string) => `'${p.replace(/'/g, "''")}'`
        const elevated = [
          "$ErrorActionPreference = 'Stop'",
          `if ((Test-Path -LiteralPath ${q(this.hostsPath)}) -and -not (Test-Path -LiteralPath ${q(backupPath)})) { Copy-Item -LiteralPath ${q(this.hostsPath)} -Destination ${q(backupPath)} }`,
          `Copy-Item -LiteralPath ${q(tempFile)} -Destination ${q(this.hostsPath)} -Force`
        ].join('; ')
        const encoded = Buffer.from(elevated, 'utf16le').toString('base64')
        await powershellService
          .runPowerShell(`Start-Process powershell.exe -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList '-NoProfile', '-EncodedCommand', '${encoded}'`, 120000)
          .catch(() => undefined)
        // Declining UAC is not an error for Start-Process, so check what is on disk
        if (fs.readFileSync(this.hostsPath, 'utf8') !== newContent) {
          return {
            success: false,
            message: 'Hosts-Datei wurde nicht gespeichert (Administratorrechte abgelehnt oder Schreibfehler).'
          }
        }
      }

      return {
        success: true,
        message: 'Hosts-Datei wurde erfolgreich gespeichert (Original unter hosts.bak gesichert).'
      }
    } catch (err: any) {
      console.error('Failed to save hosts file:', err)
      return {
        success: false,
        message: `Fehler beim Speichern der Hosts-Datei: ${err?.message || 'Unbekannt'}`
      }
    } finally {
      fs.promises.unlink(tempFile).catch(() => undefined)
    }
  }
}

export const advancedService = AdvancedService.getInstance()

