export type StorageTab = 'analyzer' | 'deep' | 'move' | 'history'
export type Kind =
  | 'unknown'
  | 'user'
  | 'app'
  | 'cache'
  | 'build'
  | 'logs'
  | 'runtime'
  | 'dependency'
  | 'model'
  | 'disk'
  | 'auth'
  | 'chats'
  | 'settings'
  | 'protected'
  | 'system'
  | 'candidate'
  | 'leftover'
export interface StorageRow {
  depth?: number
  group?: number
  recoverable?: number
  id: number
  name: string
  path: string
  dir: boolean
  bytes: number
  size: number
  date: number
  files: number
  dirs: number
  kind: Kind
  app: string
  tool?: string
  target?: string
  evidence: string
  status: string
  confidence: 'high' | 'medium' | 'low'
}
export interface Snapshot {
  ai?: boolean
  limited: boolean
  root: string
  time: number
  free: number
  total: number
  bytes: number
  size: number
  skipped: number
  inventory: boolean
  files: number
  dirs: number
  apps: Record<string, number>
  folders: Record<string, number>
}
export interface CleanupLog {
  mode?: string
  time: number
  active?: number
  removed: number
  skipped: number
  delta: number
  cancelled: boolean
}
export interface StorageQuery {
  view: 'tree' | 'files' | 'folders' | 'extensions' | 'duplicates' | 'deep' | 'move'
  expanded: number[]
  folder: number
  search: string
  sort: 'bytes' | 'name' | 'size' | 'date' | 'files'
  reverse: boolean
  offset: number
}
export interface StoragePage {
  items: StorageRow[]
  count: number
  folder: string
  up: number
  bytes: number
}
export const migrationApps = {
  OLLAMA_MODELS: 'Ollama',
  HF_HUB_CACHE: 'Hugging Face',
  lmStudio: 'LM Studio',
  PIP_CACHE_DIR: 'pip',
  GRADLE_USER_HOME: 'Gradle',
  CARGO_HOME: 'Cargo',
  RUSTUP_HOME: 'Rustup',
  NPM_CONFIG_CACHE: 'npm'
} as const
export type MigrationKey = keyof typeof migrationApps
export interface MigrationPlan {
  variable: MigrationKey
  row: number
  source: string
  folder: string
  files: number
  size: number
  status: 'copied' | 'pending' | 'active' | 'releasing' | 'released' | 'rolledBack'
  signature: string
  eligible: number
  reclaim: number
}
export interface StorageState {
  bytesChecked?: number
  bytesTotal?: number
  migration?: string
  hashing?: number
  summary?: Snapshot
  progress?: number
  skipped?: number
  cleanup?: CleanupLog
}
export interface QuarantineEntry {
  id: string
  original: string
  stored: string
  digest?: string
  identity: string
  stamp: string
  bytes: number
  time: number
  pending: boolean
}
export interface Destination {
  folder: string
  free: number
  occupied: boolean
  running: string[]
  migration?: MigrationKey
}
export interface StorageAPI {
  scanAI: () => Promise<void>
  migrations: () => Promise<MigrationPlan[]>
  migrate: (
    variable: MigrationKey,
    mode: 'copy' | 'review' | 'release' | 'rollback',
    row: number,
    de: boolean
  ) => Promise<string[] | undefined>
  duplicates: (arg: undefined, de: boolean) => Promise<{ failed: number; group: number } | undefined>
  destination: (id: number) => Promise<Destination | undefined>
  quarantine: (ids: number[], de: boolean) => Promise<void>
  recover: (id: string, restore: boolean, de: boolean) => Promise<void>
  entries: () => Promise<QuarantineEntry[]>
  scan: (folder?: number) => Promise<void>
  cancel: () => Promise<void>
  location: (id: number) => Promise<void>
  query: (q: StorageQuery) => Promise<StoragePage>
  interval: (hours: number) => Promise<void>
  history: () => Promise<{
    snapshots: Snapshot[]
    logs: CleanupLog[]
    capacity: Pick<Snapshot, 'root' | 'time' | 'free' | 'total'>[]
    hours: number
  }>
  clean: (ids: number[], de: boolean) => Promise<void>
  state: () => Promise<StorageState>
  onChange: (fn: (state: StorageState) => void) => () => void
}

export function growth(now: Record<string, number>, then: Record<string, number>) {
  return Object.entries(now)
    .filter(([k]) => Object.hasOwn(then, k))
    .map(([key, v]) => ({ key, delta: v - then[key] }))
    .sort((a, b) => b.delta - a.delta)
}
