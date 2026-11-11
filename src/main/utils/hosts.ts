export interface HostsLineEntry {
  ip: string
  host: string
  comment?: string
  isEnabled: boolean
}

interface EditedEntry extends HostsLineEntry {
  id: string
}

/** "IP host [# comment]", enabled or commented out. Anything else (comments, several hosts) returns null. */
export function parseHostsLine(line: string): HostsLineEntry | null {
  const trimmed = line.trim()
  if (!trimmed) return null
  const isCommented = trimmed.startsWith('#')
  const cleanLine = isCommented ? trimmed.replace(/^#\s*/, '') : trimmed
  const match = cleanLine.match(/^(\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b|::1|[a-fA-F0-9:]+)\s+([^\s#]+)(?:\s*#\s*(.*))?$/)
  if (!match) return null
  return { ip: match[1], host: match[2], comment: match[3] || undefined, isEnabled: !isCommented }
}

export function formatHostsEntry(entry: HostsLineEntry): string {
  const prefix = entry.isEnabled ? '' : '# '
  const commentPart = entry.comment ? `  # ${entry.comment}` : ''
  return `${prefix}${entry.ip.padEnd(18)} ${entry.host}${commentPart}`
}

/**
 * Writes the edited entries back into the current file text. Entry ids are "entry_<n>" for the n-th
 * parsed line (as getHostsFile numbers them). Lines the editor does not show stay exactly as they are,
 * unchanged entries keep their original line, removed ones are dropped, new ones go at the end.
 */
export function mergeHostsContent(original: string, entries: EditedEntry[]): string {
  const edited = new Map(entries.map((e) => [e.id, e]))
  const out: string[] = []
  let index = 0

  const lines = original.split(/\r?\n/)
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()

  for (const line of lines) {
    const parsed = parseHostsLine(line)
    if (!parsed) {
      out.push(line)
      continue
    }
    const id = `entry_${index++}`
    const entry = edited.get(id)
    if (!entry) continue
    edited.delete(id)
    const same =
      entry.ip === parsed.ip &&
      entry.host === parsed.host &&
      (entry.comment || undefined) === parsed.comment &&
      entry.isEnabled === parsed.isEnabled
    out.push(same ? line : formatHostsEntry(entry))
  }

  for (const entry of edited.values()) out.push(formatHostsEntry(entry))
  out.push('')
  return out.join('\r\n')
}
