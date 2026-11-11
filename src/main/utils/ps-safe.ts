// Characters that end or escape a PowerShell double-quoted string ("…" and the typographic quotes PowerShell
// also accepts), start a $-expression, or start a new statement line
const UNSAFE = /["`$\r\n“”„]/

/** True when the value can be put inside "…" in a PowerShell command without changing the command. */
export function isSafePsArg(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && !UNSAFE.test(value)
}
