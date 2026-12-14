// Reference parsing: find the ids a person would want to "go to" in a piece
// of text. Pure functions, no `$`, so the tests can call them directly.

export type RefType =
  | 'file'
  | 'github'
  | 'commit'
  | 'url'
  | 'session'
  | 'artifact'
  | 'host'

export type Ref = {
  type: RefType
  /** Stable key used to connect mentions across messages. */
  key: string
  /** Short text shown on chips and menu rows. */
  label: string
  /** The reference as written (a URL, a path, an id). */
  raw: string
  /** file: the path without its line suffix. */
  path?: string
  line?: number
  col?: number
  /** github: owner/repo and number; commit: optional owner/repo. */
  repo?: string
  number?: number
  kind?: 'pull' | 'issues'
  sha?: string
  /** url / artifact / github: the https address. */
  href?: string
}

export const TYPE_ORDER: readonly RefType[] = [
  'file',
  'github',
  'commit',
  'host',
  'session',
  'artifact',
  'url',
]

export const TYPE_TITLE: Record<RefType, string> = {
  file: 'Files',
  github: 'GitHub',
  commit: 'Commits',
  host: 'Containers & VMs',
  session: 'Sessions',
  artifact: 'Artifacts',
  url: 'Links',
}

const CODE_EXT =
  'ts|tsx|js|jsx|mjs|cjs|mts|cts|json|jsonc|md|mdx|txt|py|rs|go|java|kt|cs|c|h|cc|cpp|hpp|rb|php|sh|bash|zsh|ps1|psm1|bat|cmd|yml|yaml|toml|ini|cfg|conf|env|lock|html|htm|css|scss|less|vue|svelte|sql|xml|csv|tsv|log|lua|swift|dart|scala|ex|exs|zig|nix|tf|gradle|properties|plist|sln|csproj|proj|dockerfile|asar|d\\.ts'

// Characters that may end a path or URL but are punctuation in prose.
const TRAIL = /[.,;:!?)\]}'"`>*_]+$/

const URL_RE = /\bhttps?:\/\/[^\s<>"'`\])}]+[^\s<>"'`\])},.;:!?*_]/g
const SESSION_RE = /(?<![\w-])local_[0-9a-f][0-9a-f-]{7,}(?![\w-])/gi
const GH_SHORT_RE =
  /(?<![\w./-])([A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100})#(\d{1,7})(?!\w)/g
const HOST_RE = /(?<![\w-])(CT|VM|LXC)[ -]?(\d{2,6})(?![\w-])/g
const WIN_PATH = String.raw`[A-Za-z]:[\\/](?:[\w.@+~$-]+[\\/])*[\w.@+~$-]+`
const POSIX_PATH = String.raw`(?:~|\.{1,2})?\/(?:[\w.@+~-]+\/)*[\w.@+~-]+`
const REL_PATH = String.raw`(?:[\w.@+~-]+[\\/])+[\w.@+~-]*\.[A-Za-z][\w-]*`
const BARE_FILE = String.raw`[\w@+~-][\w.@+~-]*\.(?:${CODE_EXT})`
const LINE = String.raw`(?::(\d{1,7})(?::(\d{1,5}))?|#L(\d{1,7}))?`
const FILE_RE = new RegExp(
  String.raw`(?<![\w:/\\.@-])(${WIN_PATH}|${POSIX_PATH}|${REL_PATH}|${BARE_FILE})${LINE}(?![\w/\\])`,
  'g',
)
const FILE_END = new RegExp(String.raw`\.(?:${CODE_EXT})$`, 'i')
// A SHA may end a sentence ("fixed in a1b2c3d."), but not a file name.
const SHA_RE = /(?<![\w./#@:-])[0-9a-f]{7,40}(?![\w/-]|\.\w)/g

/**
 * Blank out matched spans so later, looser patterns can't match inside them.
 * One pass per pattern, so a long streaming reply costs O(length), not
 * O(matches × length).
 */
function maskAll(text: string, spans: readonly (readonly [number, number])[]): string {
  if (spans.length === 0) return text
  const parts: string[] = []
  let at = 0
  for (const [start, end] of spans) {
    if (start < at) continue
    parts.push(text.slice(at, start), ' '.repeat(end - start))
    at = end
  }
  parts.push(text.slice(at))
  return parts.join('')
}

/**
 * A path that names a folder or a workspace, not a file: no extension on
 * its last part, a trailing slash, or a .code-workspace file (which opens a
 * whole workspace and its settings).
 */
export function isFolderLike(path: string): boolean {
  const p = path.replace(/\\/g, '/')
  if (/\/$/.test(p)) return true
  const base = p.split('/').pop() ?? p
  if (/\.code-workspace$/i.test(base)) return true
  return !/\.[A-Za-z0-9]+$/.test(base)
}

function trimTrail(s: string): string {
  // Keep a balanced closing paren in a URL like .../Foo_(bar).
  let out = s.replace(TRAIL, '')
  if (s.length > out.length && s[out.length] === ')' && out.includes('(')) {
    out += ')'
  }
  return out
}

const GH_URL =
  /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/(pull|issues)\/(\d+)/i
const GH_COMMIT_URL =
  /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/commit\/([0-9a-f]{7,40})/i
const ARTIFACT_URL =
  /^https:\/\/(?:www\.)?claude\.ai\/(?:public\/)?artifacts?\/([\w-]+)/i

export function parseUrl(raw: string): Ref {
  const href = trimTrail(raw)
  const gh = GH_URL.exec(href)
  if (gh) {
    const [, repo, kind, n] = gh
    return githubRef(repo!, Number(n), kind!.toLowerCase() as 'pull' | 'issues', href)
  }
  const commit = GH_COMMIT_URL.exec(href)
  if (commit) {
    return commitRef(commit[2]!, commit[1]!)
  }
  const art = ARTIFACT_URL.exec(href)
  if (art) {
    return {
      type: 'artifact',
      key: `artifact:${art[1]!.toLowerCase()}`,
      label: `artifact ${art[1]!.slice(0, 8)}`,
      raw: href,
      href,
    }
  }
  // The host is shown whole, never cut: a shortened label could hide the
  // real domain (github.com.example.evil). Only the path is shortened.
  let label = shorten(href, 48)
  try {
    const u = new URL(href)
    const path = u.pathname.length > 1 ? u.pathname : ''
    label = u.host + (path ? shorten(path, Math.max(16, 48 - u.host.length)) : '')
  } catch {}
  return {
    type: 'url',
    key: `url:${href.replace(/\/$/, '').toLowerCase()}`,
    label,
    raw: href,
    href,
  }
}

function githubRef(
  repo: string,
  number: number,
  kind: 'pull' | 'issues' | undefined,
  raw: string,
): Ref {
  return {
    type: 'github',
    key: `github:${repo.toLowerCase()}#${number}`,
    label: `${repo}#${number}`,
    raw,
    repo,
    number,
    kind,
    href: `https://github.com/${repo}/${kind ?? 'issues'}/${number}`,
  }
}

function commitRef(sha: string, repo?: string): Ref {
  const s = sha.toLowerCase()
  return {
    type: 'commit',
    // Short and long forms of one SHA connect: key on the first 7.
    key: `commit:${s.slice(0, 7)}`,
    label: s.slice(0, 7),
    raw: sha,
    sha: s,
    repo,
    href: repo ? `https://github.com/${repo}/commit/${s}` : undefined,
  }
}

export function normalizePath(p: string): string {
  let out = p.replace(/\\/g, '/').replace(/^\.\//, '')
  if (/^[A-Za-z]:\//.test(out)) {
    out = out[0]!.toUpperCase() + out.slice(1)
    return out.toLowerCase()
  }
  return out
}

export function fileRef(path: string, line?: number, col?: number): Ref {
  const base = path.split(/[\\/]/).pop() || path
  return {
    type: 'file',
    key: `file:${normalizePath(path)}`,
    label: line ? `${base}:${line}` : base,
    raw: line ? `${path}:${line}${col ? `:${col}` : ''}` : path,
    path,
    line,
    col,
  }
}

function looksLikeSha(s: string): boolean {
  // Needs a letter and a digit, so plain numbers and words like "deadbeef"
  // (no digit) or "1234567" (no letter) are left alone.
  return /[a-f]/.test(s) && /\d/.test(s)
}

function shorten(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s
}

/**
 * Every reference in `text`, in order of appearance, one per distinct key.
 * Patterns run from strictest to loosest and mask what they take.
 */
export function findRefs(text: string, max = 40): Ref[] {
  if (!text) return []
  let work = text.length > 200_000 ? text.slice(0, 200_000) : text
  const found: { at: number; ref: Ref }[] = []

  const take = (re: RegExp, make: (m: RegExpExecArray) => Ref | undefined) => {
    re.lastIndex = 0
    const spans: [number, number][] = []
    for (let m = re.exec(work); m; m = re.exec(work)) {
      const ref = make(m)
      if (!ref) continue
      found.push({ at: m.index, ref })
      spans.push([m.index, m.index + m[0].length])
    }
    work = maskAll(work, spans)
  }

  take(URL_RE, m => parseUrl(m[0]))
  take(SESSION_RE, m => ({
    type: 'session',
    key: `session:${m[0].toLowerCase()}`,
    label: shorten(m[0], 18),
    raw: m[0],
  }))
  // owner/repo#N, but not a file anchor like docs/readme.md#12
  take(GH_SHORT_RE, m =>
    FILE_END.test(m[1]!) ? undefined : githubRef(m[1]!, Number(m[2]), undefined, m[0]),
  )
  take(HOST_RE, m => {
    const prefix = m[1] === 'LXC' ? 'CT' : m[1]!
    const id = `${prefix}${m[2]}`
    return { type: 'host', key: `host:${id}`, label: id, raw: m[0] }
  })
  take(FILE_RE, m => {
    const path = m[1]!
    // A lone "/" word, or a path that is only dots, is not a file.
    if (/^[./~]+$/.test(path)) return undefined
    // "and/or", "w/o", "1/2": a relative path needs an extension or a dot dir.
    if (!/[\\/]/.test(path) || /^[A-Za-z]:|^[~./]/.test(path) || /\.[A-Za-z]/.test(path)) {
      const line = Number(m[2] ?? m[4]) || undefined
      const col = Number(m[3]) || undefined
      return fileRef(path, line, col)
    }
    return undefined
  })
  take(SHA_RE, m => (looksLikeSha(m[0]) ? commitRef(m[0]) : undefined))

  found.sort((a, b) => a.at - b.at)
  const seen = new Set<string>()
  const out: Ref[] = []
  for (const { ref } of found) {
    if (seen.has(ref.key)) continue
    seen.add(ref.key)
    out.push(ref)
    if (out.length >= max) break
  }
  return out
}

/** Tool inputs: path-like fields are files whole (spaces included). */
const PATH_FIELDS = new Set(['file_path', 'path', 'notebook_path', 'cwd'])

export function refsOfToolInput(input: unknown): Ref[] {
  if (!input || typeof input !== 'object') return []
  const refs: Ref[] = []
  const texts: string[] = []
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (typeof v !== 'string' || !v) continue
    if (PATH_FIELDS.has(k) && k !== 'cwd') refs.push(fileRef(v))
    else if (k !== 'old_string' && k !== 'new_string' && k !== 'content') texts.push(v)
  }
  const seen = new Set(refs.map(r => r.key))
  for (const r of findRefs(texts.join('\n'))) {
    if (!seen.has(r.key)) {
      seen.add(r.key)
      refs.push(r)
    }
  }
  return refs
}

// --- host lookup table -------------------------------------------------------

export type HostTarget = { kind: 'https'; href: string } | { kind: 'text'; text: string }

/**
 * Parse the `hosts` option: entries split by `;` or newlines, each
 * `NAME=target`. A target starting with https:// opens as a link; anything
 * else (an ssh command, an IP) is copied. `CT*=https://proxmox.example.com:8006/#v1:0:=lxc%2F{id}`
 * is a pattern for every CT, `{id}` being its number.
 */
export function parseHostTable(raw: string): Map<string, HostTarget> {
  const table = new Map<string, HostTarget>()
  for (const part of raw.split(/[;\n]/)) {
    const eq = part.indexOf('=')
    if (eq < 1) continue
    const name = part.slice(0, eq).trim().toUpperCase().replace(/^LXC/, 'CT')
    const target = part.slice(eq + 1).trim()
    if (!name || !target) continue
    table.set(
      name,
      /^https:\/\//i.test(target) ? { kind: 'https', href: target } : { kind: 'text', text: target },
    )
  }
  return table
}

export function lookupHost(
  table: Map<string, HostTarget>,
  id: string,
): HostTarget | undefined {
  const direct = table.get(id)
  if (direct) return direct
  const m = /^(CT|VM)(\d+)$/.exec(id)
  if (!m) return undefined
  const pattern = table.get(`${m[1]}*`)
  if (!pattern) return undefined
  return pattern.kind === 'https'
    ? { kind: 'https', href: pattern.href.replaceAll('{id}', m[2]!) }
    : { kind: 'text', text: pattern.text.replaceAll('{id}', m[2]!) }
}
