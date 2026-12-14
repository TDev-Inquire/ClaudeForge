// What the right-click menu offers for a reference, as plain descriptors.
// register.tsx turns them into Button and Link rows and runs the actions.

import { isFolderLike, lookupHost, type HostTarget, type Ref } from './refs'
import type { ThreadIndex } from './threads'

export type Action =
  | { do: 'open-file'; path: string; line?: number; col?: number }
  | { do: 'reveal'; path: string }
  | { do: 'copy'; text: string; what: string }
  | { do: 'fill'; text: string }
  | { do: 'gh-view'; repo: string; number: number }
  | { do: 'git-show'; sha: string }
  | { do: 'show'; key: string; label: string }

export type MenuRow = {
  key: string
  label: string
  /** Dim second line under the label. */
  detail?: string
  /** An https: address: drawn as a Link the app opens. */
  href?: string
  action?: Action
}

export type MenuContext = {
  index: ThreadIndex
  /** The transcript row the menu opened on, if the surface said. */
  fromRow?: string
  hosts: Map<string, HostTarget>
  /** owner/repo of the session's GitHub remote, for bare SHAs. */
  repo?: string
}

function rowsFor(ref: Ref, ctx: MenuContext, n: number): MenuRow[] {
  const k = (s: string) => `${n}:${s}`
  const rows: MenuRow[] = []
  switch (ref.type) {
    case 'file': {
      const path = ref.path ?? ref.raw
      // Folders and .code-workspace files would open a whole workspace (and
      // its settings), not a file: they get Show in folder and Copy only.
      if (!isFolderLike(path)) {
        rows.push({
          key: k('open'),
          label: `Open ${ref.label} in editor`,
          detail: path,
          action: { do: 'open-file', path, line: ref.line, col: ref.col },
        })
      }
      rows.push({ key: k('reveal'), label: 'Show in folder', action: { do: 'reveal', path } })
      rows.push({ key: k('copy'), label: 'Copy path', action: { do: 'copy', text: ref.raw, what: 'path' } })
      break
    }
    case 'github': {
      rows.push({ key: k('web'), label: `Open ${ref.label} on GitHub`, href: ref.href })
      rows.push({
        key: k('gh'),
        label: `gh view ${ref.label}`,
        detail: 'Title and state, as a toast',
        action: { do: 'gh-view', repo: ref.repo!, number: ref.number! },
      })
      break
    }
    case 'commit': {
      const sha = ref.sha ?? ref.raw
      const repo = ref.repo ?? ctx.repo
      if (repo) {
        rows.push({
          key: k('web'),
          label: `Open commit ${ref.label} on GitHub`,
          href: ref.href ?? `https://github.com/${repo}/commit/${sha}`,
        })
      }
      rows.push({
        key: k('show'),
        label: `git show ${ref.label}`,
        detail: 'Subject and files, as a toast',
        action: { do: 'git-show', sha },
      })
      rows.push({ key: k('copy'), label: 'Copy SHA', action: { do: 'copy', text: sha, what: 'SHA' } })
      break
    }
    case 'session': {
      rows.push({
        key: k('ask'),
        label: 'Ask Claude about this session',
        detail: ref.raw,
        action: { do: 'fill', text: `Check on session ${ref.raw}: ` },
      })
      rows.push({ key: k('copy'), label: 'Copy session id', action: { do: 'copy', text: ref.raw, what: 'session id' } })
      break
    }
    case 'artifact': {
      rows.push({ key: k('web'), label: 'Open artifact', href: ref.href })
      rows.push({
        key: k('read'),
        label: 'Ask Claude to read it',
        action: { do: 'fill', text: `Read the artifact ${ref.href} and ` },
      })
      break
    }
    case 'url': {
      if (ref.href?.startsWith('https:')) {
        rows.push({ key: k('web'), label: `Open ${ref.label}`, href: ref.href })
      }
      rows.push({ key: k('copy'), label: 'Copy link', action: { do: 'copy', text: ref.raw, what: 'link' } })
      break
    }
    case 'host': {
      const target = lookupHost(ctx.hosts, ref.label)
      if (target?.kind === 'https') {
        rows.push({ key: k('web'), label: `Open ${ref.label}`, detail: target.href, href: target.href })
      } else if (target?.kind === 'text') {
        rows.push({
          key: k('copy'),
          label: `Copy ${target.text}`,
          detail: `${ref.label} from your hosts table`,
          action: { do: 'copy', text: target.text, what: ref.label },
        })
      }
      break
    }
  }
  rows.push(...whereRows(ref, ctx, k))
  return rows
}

function whereRows(ref: Ref, ctx: MenuContext, k: (s: string) => string): MenuRow[] {
  const t = ctx.index.get(ref.key)
  if (!t || t.rows.length < 2 || ctx.index.isNoise(t)) return []
  const others = t.rows.filter(r => r !== ctx.fromRow).map(r => `#${ctx.index.numberOf(r)}`)
  return [
    {
      key: k('where'),
      label: `Where else: ${ref.label}`,
      detail: `${t.rows.length} messages · ${others.slice(0, 6).join(', ')}${others.length > 6 ? '…' : ''}`,
      action: { do: 'show', key: ref.key, label: ref.label },
    },
  ]
}

/** All rows for the refs under the pointer, capped so the menu stays short. */
export function menuRows(refs: readonly Ref[], ctx: MenuContext, cap = 8): MenuRow[] {
  const out: MenuRow[] = []
  refs.slice(0, 3).forEach((ref, n) => {
    for (const row of rowsFor(ref, ctx, n)) {
      if (out.length < cap) out.push(row)
    }
  })
  return out
}

/** Editor command line for a file and line: VS Code-style `-g path:line:col`. */
export function editorArgv(editor: string, path: string, line?: number, col?: number): string[] {
  const target = line ? `${path}:${line}${col ? `:${col}` : ''}` : path
  const parts = editor.trim().split(/\s+/).filter(Boolean)
  const exe = parts[0] ?? 'code'
  const extra = parts.slice(1)
  if (!line) return [exe, ...extra, path]
  // code, cursor, windsurf, codium take -g; others get path:line as is.
  return /^(code|cursor|windsurf|codium|code-insiders)(\.cmd|\.exe)?$/i.test(exe.split(/[\\/]/).pop()!)
    ? [exe, ...extra, '-g', target]
    : [exe, ...extra, target]
}

/** Remote URL to owner/repo, for GitHub remotes only. */
export function githubRepoOf(remote: string | null | undefined): string | undefined {
  if (!remote) return undefined
  const m = /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(remote)
  return m?.[1]
}
