import { useEffect, useState } from 'react'
import { ChevronRight, Folder, File, ArrowUp, RefreshCw } from 'lucide-react'
import type {
  Destination,
  MigrationPlan,
  MigrationKey,
  QuarantineEntry,
  StorageQuery,
  StoragePage,
  StorageRow,
  StorageState,
  StorageTab,
  StorageAPI
} from '@shared/storage'
import { growth, migrationApps } from '@shared/storage'
import { formatBytes as fmt } from '../hooks/useCleanup'
import { useTranslation } from '../i18n/LanguageContext'

const api = window.mToolbox.storage
const button =
  'inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-fluent-card border border-fluent-border hover:bg-fluent-card-hover disabled:opacity-40'
const primary = 'px-3 py-2 rounded-lg bg-fluent-accent text-white font-semibold disabled:opacity-40'
const defaults: StorageQuery = {
  view: 'tree',
  folder: 0,
  expanded: [],
  search: '',
  sort: 'bytes',
  reverse: true,
  offset: 0
}
const signed = (n: number) => (n < 0 ? '−' : '+') + fmt(Math.abs(n))

function Quarantine() {
  const {
    t: { storage: t },
    language
  } = useTranslation()
  const [entries, setEntries] = useState<QuarantineEntry[]>([])
  const [days, setDays] = useState(Number(localStorage.getItem('storage.review')) || 30)
  const [error, setError] = useState('')
  useEffect(() => {
    api
      .entries()
      .then(setEntries)
      .catch((e) => setError(String(e)))
  }, [])
  return (
    <section className="space-y-2 bg-fluent-card p-3 rounded-xl">
      <b>
        {t.quarantine} · {fmt(entries.reduce((sum, e) => sum + e.bytes, 0))}
      </b>
      <label className="ml-3">
        {t.retention}{' '}
        <input
          className="bg-fluent-bg w-16 p-1"
          type="number"
          min={1}
          max={3650}
          value={days}
          onChange={(e) => {
            const n = Math.min(3650, Math.max(1, Number(e.target.value)))
            setDays(n)
            localStorage.setItem('storage.review', String(n))
          }}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      {entries.map((e) => (
        <div key={e.id} className="space-y-1">
          <p className="break-all select-text">
            {new Date(e.time).toLocaleDateString()} · {fmt(e.bytes)} · {e.original} → {e.stored}
          </p>
          {e.pending && <span>{t.pending} </span>}
          {Date.now() - e.time >= days * 86400000 && <b>{t.preview} </b>}
          {[true, false].map((restore) => (
            <button
              key={String(restore)}
              className={button}
              onClick={() =>
                api.recover(e.id, restore, language === 'de').catch((err) => setError(String(err)))
              }
            >
              {restore ? t.restore : t.purge}
            </button>
          ))}
        </div>
      ))}
    </section>
  )
}

function History() {
  const {
    t: { storage: t }
  } = useTranslation()
  const [data, setData] = useState<Awaited<ReturnType<StorageAPI['history']>>>()
  const [root, setRoot] = useState('')
  const [threshold, setThreshold] = useState(Number(localStorage.getItem('storage.threshold')) || 0)
  const [days, setDays] = useState(0)
  const [error, setError] = useState('')
  useEffect(() => {
    api
      .history()
      .then(setData)
      .catch((e) => setError(String(e)))
  }, [])
  if (!data) return <p>{error || '…'}</p>
  const snapshots = data.snapshots.filter((s) => s.root === (root || data.snapshots[0].root))
  const capacity = data.capacity.filter((s) => s.root === snapshots[0]?.root.slice(0, 3))
  const now = snapshots[0],
    past = snapshots.slice(1).find((s) => s.time <= now.time - days * 86400000)
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <select className={button} value={root} onChange={(e) => setRoot(e.target.value)}>
          {[...new Set(data.snapshots.map((s) => s.root))].map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
        {[0, 1, 7, 30].map((n) => (
          <button key={n} className={days === n ? primary : button} onClick={() => setDays(n)}>
            {n ? n + ' ' + t.days : t.previous}
          </button>
        ))}
      </div>
      <div className="flex items-center flex-wrap gap-3">
        <label>
          {t.capacity}{' '}
          <select
            className={button}
            value={data.hours}
            onChange={(e) => {
              const hours = Number(e.target.value)
              api
                .interval(hours)
                .then(() => setData({ ...data, hours }))
                .catch((e) => setError(String(e)))
            }}
          >
            {[0, 1, 6, 24].map((h) => (
              <option key={h} value={h}>
                {h ? h + ' h' : t.off}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t.threshold}{' '}
          <input
            className="bg-fluent-card p-2 w-20"
            type="number"
            min={0}
            value={threshold}
            onChange={(e) => {
              const n = Math.max(0, Number(e.target.value))
              setThreshold(n)
              localStorage.setItem('storage.threshold', String(n))
            }}
          />{' '}
          GB
        </label>
      </div>
      {error && <p role="alert">{error}</p>}
      <Quarantine />
      <p className="text-fluent-muted">{t.compare}</p>
      {[...snapshots, ...capacity]
        .sort((a, b) => b.time - a.time)
        .slice(0, 12)
        .map((s) => (
          <div key={s.time} className="flex items-center gap-3">
            <span className={s.free < threshold * 1073741824 ? 'text-amber-500' : ''}>
              {new Date(s.time).toLocaleString()} · {s.root.slice(0, 3)}
            </span>
            <div className="flex-1 h-2 rounded bg-fluent-card">
              <div
                className="bg-fluent-accent h-full rounded"
                style={{ width: 100 - (100 * s.free) / s.total + '%' }}
              />
            </div>
            {fmt(s.total - s.free)} / {fmt(s.total)} · {t.free} {fmt(s.free)}{' '}
            {'skipped' in s && (
              <span>
                {t.skipped} {Number(s.skipped)}
              </span>
            )}
          </div>
        ))}
      {past ? (
        <>
          <h3>
            {t.growth} {new Date(past.time).toLocaleString()}
          </h3>
          <div className="grid md:grid-cols-2 gap-3">
            {(['apps', 'folders'] as const).map((key) => (
              <div key={key} className="bg-fluent-card rounded-xl p-3 space-y-2">
                <b>{key === 'apps' ? t.appLabel : t.folders}</b>
                {growth(now[key], past[key])
                  .filter((r) => r.delta > 0)
                  .slice(0, 12)
                  .map((r) => (
                    <div key={r.key} className="flex gap-2 justify-between">
                      <span title={r.key} className="truncate">
                        {r.key}
                      </span>
                      <b className="whitespace-nowrap">{signed(r.delta)}</b>
                    </div>
                  ))}
              </div>
            ))}
          </div>
        </>
      ) : (
        <p>{t.empty}</p>
      )}
      {data.logs.map((l) => (
        <p key={l.time}>
          {new Date(l.time).toLocaleString()} · npm ·{' '}
          {l.mode === 'restore' ? t.restore : l.mode === 'quarantine' ? t.quarantine : t.removed} {l.removed}{' '}
          · {t.skipped} {l.skipped} · {t.delta} {signed(l.delta)}
          {!!l.active && (
            <span className="block text-amber-500">
              {t.nodeActive} ({l.active})
            </span>
          )}
        </p>
      ))}
    </section>
  )
}

export function StoragePanel({ tab }: { tab: StorageTab }) {
  const {
    t: { storage: t },
    language
  } = useTranslation()
  const [state, setState] = useState<StorageState>({})
  const [q, setQ] = useState(defaults)
  const [page, setPage] = useState<StoragePage>()
  const [review, setReview] = useState<{ variable: MigrationKey; paths: string[] }>()
  const [plans, setPlans] = useState<MigrationPlan[]>([])
  const [target, setTarget] = useState<Destination>()
  const [row, setRow] = useState<StorageRow>()
  const [ids, setIds] = useState<number[]>([])
  const [error, setError] = useState('')
  const s = state.summary,
    log = state.cleanup
  const [hashing, setHashing] = useState(false)
  const [failed, setFailed] = useState(0)
  const busy = state.progress !== undefined || hashing
  const view = tab === 'deep' || tab === 'move' ? tab : q.view
  const fail = (e: unknown) => setError(String(e).includes('cancelled') ? t.cancelled : String(e))
  const refreshPlan = () => api.migrations().then(setPlans).catch(fail)
  useEffect(() => {
    if (tab === 'move') void refreshPlan()
  }, [tab, state.migration])
  const migrate = (variable: MigrationKey, mode: 'copy' | 'review' | 'release' | 'rollback') => {
    setReview(undefined)
    setError('')
    api
      .migrate(variable, mode, row?.id ?? -1, language === 'de')
      .then((paths) => {
        if (paths) setReview({ variable, paths })
      })
      .catch((e) => {
        const code = String(e).split(': ').at(-1)
        if (code === 'active') setError(t.running)
        else if (code === 'files') setError(t.migrationFiles)
        else if (code === 'changed' || code === 'setting') setError(t.migrationChanged)
        else fail(e)
      })
      .finally(refreshPlan)
  }
  const change = (patch: Partial<StorageQuery>) => {
    setRow(undefined)
    setQ((old) => ({ ...old, offset: 0, ...patch }))
  }
  const scan = (id?: number) => {
    setError('')
    api.scan(id).catch(fail)
  }
  useEffect(() => {
    api.state().then(setState).catch(fail)
    return api.onChange(setState)
  }, [])
  useEffect(() => {
    setIds([])
    setPage(undefined)
    change(defaults)
  }, [s?.time, tab])
  useEffect(() => {
    if (!s || tab === 'history') return
    let live = true
    const timer = setTimeout(
      () =>
        api
          .query({ ...q, view })
          .then((result) => {
            if (live) setPage(result)
          })
          .catch((e) => {
            if (live) fail(e)
          }),
      120
    )
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [q, s, tab, view])
  useEffect(() => setTarget(undefined), [row])
  const scanAI = () => {
    setError('')
    api.scanAI().catch(fail)
  }
  const advice = (r: StorageRow) =>
    r.kind === 'auth'
      ? t.authHint
      : r.kind === 'settings'
        ? t.settingsHint
        : r.kind === 'chats'
          ? t.chatHint
          : r.kind === 'runtime'
            ? t.runtimeHint
            : r.kind === 'disk'
              ? t.diskHint
              : r.kind === 'model'
                ? r.app === 'LM Studio'
                  ? t.lmHint
                  : t.modelHint
                : r.kind === 'system'
                  ? t.sysHint
                  : r.kind === 'cache'
                    ? t.cacheHint
                    : r.kind === 'candidate' || r.kind === 'logs'
                      ? t.logHint
                      : r.kind === 'leftover'
                        ? t.leftHint
                        : t.advice
  const risk = (r: StorageRow) =>
    r.kind === 'candidate' ? t.low : ['cache', 'logs', 'build'].includes(r.kind) ? t.medium : t.high
  const enter = (r: StorageRow) => {
    if (view === 'tree' && r.dir) change({ folder: r.id, search: '', expanded: [] })
    else setRow(r)
  }
  const heading = (key: StorageQuery['sort']) => (
    <th className="p-2 resize-x overflow-hidden" style={{ minWidth: 85 }}>
      <button onClick={() => change({ sort: key, reverse: q.sort === key ? !q.reverse : key !== 'name' })}>
        {t[key]} {q.sort === key ? (q.reverse ? '↓' : '↑') : ''}
      </button>
    </th>
  )
  return (
    <div className="space-y-3 text-xs">
      <div className="flex flex-wrap gap-2 items-center">
        {busy ? (
          <>
            {state.bytesChecked && state.bytesTotal ? (
              <progress className="accent-fluent-accent" value={state.bytesChecked} max={state.bytesTotal} />
            ) : (
              <progress className="accent-fluent-accent" />
            )}
            {state.migration ? t.migrationProgress : hashing ? t.duplicates : t.scanning} ·{' '}
            {state.bytesChecked && state.bytesTotal
              ? fmt(state.bytesChecked) + ' / ' + fmt(state.bytesTotal)
              : (state.progress ?? state.hashing ?? 0)}{' '}
            <button className={button} onClick={() => api.cancel().catch(fail)}>
              {t.stop}
            </button>
          </>
        ) : (
          <button className={primary} onClick={() => scan()}>
            {t.scan}
          </button>
        )}
        {!busy && tab !== 'history' && (
          <button className={button} onClick={scanAI} title={t.aiHint}>
            {t.aiScan}
          </button>
        )}
        <button className={button} onClick={() => window.mToolbox.cleanup.openStorageSense().catch(fail)}>
          {t.windowsSettings}
        </button>
        {s && (
          <span className="text-fluent-muted">
            {t.bytes} {fmt(s.bytes)} · {t.size} {fmt(s.size)} · {s.files} {t.files} · {s.dirs} {t.folders} ·{' '}
            {t.skipped} {s.skipped}
          </span>
        )}
      </div>
      {error && (
        <p role="alert" className="break-all text-amber-500">
          {error}
        </p>
      )}
      {log && (
        <p>
          npm · {log.mode === 'restore' ? t.restore : log.mode === 'quarantine' ? t.quarantine : t.removed}{' '}
          {log.removed} · {t.skipped} {log.skipped} · {t.delta} {signed(log.delta)}
          {!!log.active && (
            <span className="block text-amber-500">
              {t.nodeActive} ({log.active})
            </span>
          )}
        </p>
      )}
      {tab === 'move' &&
        !busy &&
        plans.map((plan) => (
          <details
            key={plan.variable}
            className="space-y-2 bg-fluent-card border border-fluent-border p-3 rounded-xl"
            open={plans.length === 1 || review?.variable === plan.variable}
          >
            <summary className="font-semibold cursor-pointer">
              {migrationApps[plan.variable]} · {plan.variable !== 'lmStudio' && plan.variable + ' · '}
              {plan.status === 'copied'
                ? t.lmCopied
                : plan.status === 'rolledBack'
                  ? t.migrationReset
                  : plan.status === 'active'
                    ? t.migrationActive
                    : plan.status === 'released'
                      ? t.migrationReleased
                      : t.migrationPending}
            </summary>
            <p className="break-all select-text">
              {plan.source} → {plan.folder} · {plan.files} {t.files} · {fmt(plan.size)}
            </p>
            <p>
              {plan.variable === 'lmStudio' ? t.lmHint : t.migrationRestart}{' '}
              {plan.variable === 'CARGO_HOME' && t.cargoPath}
              {['OLLAMA_MODELS', 'HF_HUB_CACHE'].includes(plan.variable) && t.modelHint}
            </p>
            {plan.status !== 'rolledBack' && plan.status !== 'copied' && (
              <button className={button} onClick={() => migrate(plan.variable, 'rollback')}>
                {t.migrationUndo}
              </button>
            )}
            {plan.status === 'active' && plan.eligible > 0 && (
              <button className={button + ' ml-2'} onClick={() => migrate(plan.variable, 'review')}>
                {t.preview} · {plan.eligible} {t.files} · ≤ {fmt(plan.reclaim)}
              </button>
            )}
            {plan.status === 'active' &&
              review?.variable === plan.variable &&
              review.paths.length === plan.eligible && (
                <>
                  <textarea
                    aria-label={t.preview}
                    readOnly
                    className="block w-full bg-fluent-bg p-2"
                    rows={6}
                    value={review.paths.map((key) => plan.source + '\\' + key).join('\n')}
                  />
                  <button className={button} onClick={() => migrate(plan.variable, 'release')}>
                    {t.migrationRelease}
                  </button>
                </>
              )}
          </details>
        ))}
      {tab === 'history' ? (
        <History key={s?.time || log?.time} />
      ) : !s ? (
        !busy && <p>{t.intro}</p>
      ) : (
        <>
          <p className="break-all">
            {s.ai ? t.aiHint : s.root} {s.limited && <b className="text-amber-500">{t.limit}</b>}{' '}
            {!s.ai && !s.inventory && t.noInventory} {s.skipped > 0 && t.partial}
          </p>
          {s.ai && tab === 'deep' && (
            <div className="flex flex-wrap gap-2">
              {Object.entries(s.apps).map(([app, n]) => (
                <button
                  key={app}
                  className={q.search === app ? primary : button}
                  onClick={() => change({ search: q.search === app ? '' : app })}
                >
                  {app} · {fmt(n)}
                </button>
              ))}
            </div>
          )}
          {tab === 'move' && (
            <p className="text-fluent-muted">
              {t.migrationIntro} {t.guide} · {t.steps}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {tab === 'analyzer' &&
              (['tree', 'files', 'folders', 'extensions'] as const).map((v) => (
                <button
                  key={v}
                  className={view === v ? primary : button}
                  onClick={() => change({ ...defaults, view: v })}
                >
                  {t[v]}
                </button>
              ))}
            {tab === 'analyzer' && (
              <button
                className={view === 'duplicates' ? primary : button}
                disabled={busy || s.limited}
                onClick={() => {
                  setHashing(true)
                  api
                    .duplicates(undefined, language === 'de')
                    .then((result) => {
                      if (result) {
                        setFailed(result.failed)
                        change({ ...defaults, view: 'duplicates' })
                      }
                    })
                    .catch(fail)
                    .finally(() => setHashing(false))
                }}
              >
                {t.duplicates}
              </button>
            )}
            <input
              className={button + ' flex-1'}
              maxLength={512}
              placeholder={t.search}
              value={q.search}
              onChange={(e) => change({ search: e.target.value })}
            />
            {ids.length > 0 && (
              <button className={button} onClick={() => api.quarantine(ids, language === 'de').catch(fail)}>
                {t.quarantine}
              </button>
            )}
            {ids.length > 0 && (
              <button className={primary} onClick={() => api.clean(ids, language === 'de').catch(fail)}>
                {t.preview} ({ids.length})
              </button>
            )}
          </div>
          {view === 'duplicates' && (
            <p>
              {t.match} · {t.skipped} {failed}
            </p>
          )}
          {page && (
            <>
              {view === 'tree' && !q.search && (
                <div className="flex gap-2 items-center">
                  <button
                    className={button}
                    title={t.up}
                    disabled={page.up < 0}
                    onClick={() => change({ folder: page.up, expanded: [] })}
                  >
                    <ArrowUp size={14} />
                  </button>
                  <span className="truncate" title={page.folder}>
                    {page.folder}
                  </span>
                  <button
                    className={button}
                    onClick={() => (s.ai && q.folder === 0 ? scanAI() : scan(q.folder))}
                  >
                    <RefreshCw size={13} />
                    {t.rescan}
                  </button>
                </div>
              )}
              {row && row.id >= 0 && (
                <div className="bg-fluent-card border border-fluent-border rounded-xl p-3 space-y-2">
                  <b className="break-all select-text">{row.path}</b>
                  {row.group && (
                    <p>
                      {t.reclaim} {fmt(row.recoverable || 0)}
                    </p>
                  )}
                  <p>
                    {row.app || '—'} · {t[row.kind]} · {t.risk} {risk(row)} · {t.confidence}{' '}
                    {t[row.confidence]} · {t.evidence} {row.evidence || '—'}
                  </p>
                  <p>
                    {advice(row)} {row.status && t.sharedHint} {row.tool}{' '}
                    {row.target && ' → …\\' + row.target}
                  </p>
                  <div className="flex gap-2">
                    <button className={button} onClick={() => api.location(row.id).catch(fail)}>
                      {t.open}
                    </button>
                    <button
                      className={button}
                      onClick={() => navigator.clipboard.writeText(row.path).catch(fail)}
                    >
                      {t.copy}
                    </button>
                    {row.target && (
                      <button
                        className={button}
                        onClick={() => api.destination(row.id).then(setTarget).catch(fail)}
                      >
                        {t.target}
                      </button>
                    )}
                    {row.dir && (
                      <button className={button} onClick={() => scan(row.id)}>
                        {t.rescan}
                      </button>
                    )}
                  </div>
                  {target && (
                    <div className="space-y-1 break-all">
                      <p>
                        {row.path} → {target.folder} · {row.files} {t.files} · {fmt(row.size)} · {t.free}{' '}
                        {fmt(target.free)}
                      </p>
                      {target.occupied && <p className="text-amber-500">{t.destination}</p>}
                      {target.free < row.size && <p className="text-amber-500">{t.insufficient}</p>}
                      <p>{target.running.length ? t.running + ' ' + target.running.join(', ') : t.verify}</p>
                      {target.migration &&
                        !plans.some(
                          (p) =>
                            p.variable === target.migration &&
                            p.status !== 'rolledBack' &&
                            p.status !== 'copied'
                        ) && (
                          <button
                            className={primary}
                            disabled={target.occupied || target.free < row.size || !!target.running.length}
                            onClick={() => target.migration && migrate(target.migration, 'copy')}
                          >
                            {target.migration === 'lmStudio'
                              ? t.lmCopy
                              : t.migrationCopy + ' · ' + target.migration}
                          </button>
                        )}
                    </div>
                  )}
                </div>
              )}
              <div className="overflow-auto max-h-[52vh] rounded-xl border border-fluent-border">
                <table className="w-full text-left whitespace-nowrap tabular-nums">
                  <thead className="sticky top-0 bg-fluent-bg z-10">
                    <tr>
                      {heading('name')}
                      {heading('bytes')}
                      {heading('size')}
                      {heading('files')}
                      {view !== 'extensions' && (
                        <>
                          <th>{t.appLabel}</th>
                          <th>{t.kind}</th>
                          {view === 'deep' && <th>{t.confidence}</th>}
                          {view === 'move' && <th>{t.guide}</th>}
                          {heading('date')}
                        </>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {page.items.map((r) => (
                      <tr
                        key={r.id < 0 ? r.name : r.id}
                        className="border-t border-fluent-border hover:bg-fluent-card cursor-pointer"
                        onClick={() => setRow(r)}
                        onContextMenu={(e) => {
                          e.preventDefault()
                          setRow(r)
                        }}
                      >
                        <td className="px-2 py-1.5 max-w-[28vw] truncate" title={r.path}>
                          {view === 'tree' && !q.search && r.dir && (
                            <button
                              className="p-1 align-middle"
                              style={{ marginLeft: q.expanded.length ? (r.depth || 0) * 14 : 0 }}
                              aria-label={r.name}
                              aria-expanded={q.expanded.includes(r.id)}
                              onClick={(e) => {
                                e.stopPropagation()
                                change({
                                  offset: q.offset,
                                  expanded: q.expanded.includes(r.id)
                                    ? q.expanded.filter((n) => n !== r.id)
                                    : [...q.expanded, r.id]
                                })
                              }}
                            >
                              <ChevronRight
                                className={q.expanded.includes(r.id) ? 'rotate-90' : ''}
                                size={13}
                              />
                            </button>
                          )}
                          {r.kind === 'candidate' && (
                            <input
                              className="mr-2"
                              aria-label={t.select + ' ' + r.name}
                              type="checkbox"
                              checked={ids.includes(r.id)}
                              disabled={ids.length >= 100 && !ids.includes(r.id)}
                              onChange={(e) =>
                                setIds(e.target.checked ? [...ids, r.id] : ids.filter((i) => i !== r.id))
                              }
                            />
                          )}
                          {r.id < 0 ? (
                            r.name
                          ) : (
                            <button
                              style={{
                                marginLeft:
                                  view === 'tree' && !q.search && !r.dir && q.expanded.length
                                    ? (r.depth || 0) * 14
                                    : 0
                              }}
                              className="inline-flex items-center gap-1"
                              onClick={(e) => {
                                e.stopPropagation()
                                enter(r)
                              }}
                            >
                              {r.dir ? (
                                <>
                                  <Folder size={14} />
                                </>
                              ) : (
                                <File size={13} />
                              )}
                              {r.group && '#' + r.group + ' · '}
                              {r.name}
                            </button>
                          )}
                        </td>
                        <td className="p-2">
                          {fmt(r.bytes)}
                          <div
                            className="bg-fluent-accent h-1 rounded"
                            style={{
                              width:
                                Math.min(
                                  100,
                                  (100 * r.bytes) /
                                    Math.max(1, view === 'tree' && !q.search ? page.bytes : s.bytes)
                                ) + '%'
                            }}
                          />
                        </td>
                        <td className="p-2">{fmt(r.size)}</td>
                        <td className="p-2">{r.files}</td>
                        {r.id >= 0 && (
                          <>
                            <td className="pr-3 max-w-40 truncate">{r.app || '—'}</td>
                            <td className="pr-3">{t[r.kind]}</td>
                            {view === 'deep' && <td>{t[r.confidence]}</td>}
                            {view === 'move' && (
                              <td>
                                {r.tool} → …\\{r.target}
                              </td>
                            )}
                            <td className="p-2">{new Date(r.date).toLocaleDateString()}</td>
                          </>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!page.count && <p className="p-4">{tab === 'move' ? t.noTarget : t.empty}</p>}
              </div>
              <div className="flex items-center gap-3">
                <button
                  className={button}
                  disabled={!q.offset}
                  onClick={() => change({ offset: q.offset - 100 })}
                >
                  ←
                </button>
                {Math.min(q.offset + 1, page.count)}–{Math.min(q.offset + 100, page.count)} / {page.count}
                <button
                  className={button}
                  disabled={q.offset + 100 >= page.count}
                  onClick={() => change({ offset: q.offset + 100 })}
                >
                  →
                </button>
              </div>
            </>
          )}
        </>
      )}
    </div>
  )
}
