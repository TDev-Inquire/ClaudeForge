import type {
  BoxProps,
  ElementConstructor,
  EngineInterface,
  MarkdownProps,
  Register,
  RenderElement,
} from 'claude-code'

type Els = {
  Box: ElementConstructor<BoxProps>
  Markdown: ElementConstructor<MarkdownProps>
}

import { editorArgv, githubRepoOf, menuRows, type Action, type MenuRow } from './menu'
import {
  findRefs,
  isFolderLike,
  normalizePath,
  parseHostTable,
  TYPE_ORDER,
  TYPE_TITLE,
  type Ref,
} from './refs'
import { launchFor, resolveProgram, type LaunchEnv } from './launch'
import { ThreadIndex } from './threads'

const PANE = 'ref-threads'

// The index lives in the module: a reload empties it and the redraw that
// follows every reload fills it again from the rows as they draw.
const index = new ThreadIndex()
const parsed = new Map<string, { text: string; refs: Ref[] }>()
// The reference the /refs pane is narrowed to, if any.
let focus: string | undefined
let repo: string | undefined
let cwd: string | undefined
let sysname = ''
let pending = false

function bump($: EngineInterface): void {
  if (pending) return
  pending = true
  void Promise.resolve().then(() => {
    pending = false
    $.ui.invalidate('ui.render')
  })
}

function refsOfRow(requestId: string, text: string, of: () => Ref[]): Ref[] {
  const hit = parsed.get(requestId)
  if (hit && hit.text === text) return hit.refs
  const refs = of()
  parsed.set(requestId, { text, refs })
  return refs
}

function isAbsolute(p: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('/') || p.startsWith('\\\\')
}

function resolvePath(p: string): string {
  if (isAbsolute(p) || !cwd) return p
  const sep = cwd.includes('\\') && !cwd.includes('/') ? '\\' : '/'
  return `${cwd.replace(/[\\/]+$/, '')}${sep}${p.replace(/^\.[\\/]/, '')}`
}

const isWindows = () => /windows|win32|mingw|msys|cygwin/i.test(sysname)

async function launchEnv($: EngineInterface): Promise<LaunchEnv> {
  // $.env.get takes literal names, so the variables read can be listed.
  if (isWindows()) {
    return {
      isWindows: true,
      path: (await $.env.get('Path')) ?? (await $.env.get('PATH')) ?? '',
      pathext: await $.env.get('PATHEXT'),
      sessionCwd: cwd,
      systemRoot: (await $.env.get('SystemRoot')) ?? 'C:\\Windows',
      home: await $.env.get('USERPROFILE'),
    }
  }
  return {
    isWindows: false,
    path: (await $.env.get('PATH')) ?? '',
    sessionCwd: cwd,
    home: await $.env.get('HOME'),
  }
}

/**
 * Run a host program by name without letting the session's folder supply
 * it (see launch.ts): resolved through PATH, started from the user's home.
 */
async function run($: EngineInterface, name: string, args: string[]) {
  const env = await launchEnv($)
  const program = await resolveProgram(name, env, p => $.fs.exists(p).catch(() => false))
  if (!program) throw new Error(`${name} not found on PATH (outside this project)`)
  const launch = launchFor(program, args, env)
  if (typeof launch === 'string') throw new Error(launch)
  return await $.process.run(launch.argv, { cwd: launch.cwd, timeoutMs: 15_000 })
}

/** Open the /refs pane on one reference: its mentions, numbered, with snippets. */
async function show($: EngineInterface, key: string, label: string): Promise<void> {
  focus = key
  await $.ui.open({ id: PANE, title: `References · ${label}` })
  $.ui.invalidate('ui.render')
}

/**
 * Background, not a thread: a folder (a path with no extension, like the
 * project being worked in) or the session's own folder.
 */
function isBackground(r: Ref): boolean {
  if (r.type !== 'file') return false
  const p = normalizePath(r.path ?? r.raw).replace(/\/+$/, '')
  if (cwd && normalizePath(cwd).replace(/\/+$/, '').endsWith(p)) return true
  return isFolderLike(p)
}

const cfg = {
  hosts: new Map() as ReturnType<typeof parseHostTable>,
  editor: 'code',
  min: 2,
  maxChips: 3,
}

async function act($: EngineInterface, a: Action, surface: string): Promise<void> {
  try {
    switch (a.do) {
      case 'open-file': {
        if (isFolderLike(a.path)) {
          $.ui.toast(`Not opening ${a.path}: only files open in the editor`)
          return
        }
        const path = resolvePath(a.path)
        const [exe, ...args] = editorArgv(cfg.editor, path, a.line, a.col)
        const out = await run($, exe!, args)
        if (out.exitCode !== 0) {
          $.ui.toast(`${cfg.editor} could not open ${a.path}: ${(out.stderr || out.stdout).trim().slice(0, 120)}`)
        }
        return
      }
      case 'reveal': {
        const path = resolvePath(a.path)
        if (isWindows()) {
          const root = (await launchEnv($)).systemRoot ?? 'C:\\Windows'
          await run($, `${root}\\explorer.exe`, [`/select,${path.replace(/\//g, '\\')}`])
        } else if (/darwin/i.test(sysname)) await run($, 'open', ['-R', path])
        else await run($, 'xdg-open', [path.replace(/[\\/][^\\/]*$/, '') || '/'])
        return
      }
      case 'copy': {
        const out = await $.ui.copy({ text: a.text, surface: surface as 'desktop' })
        $.ui.toast(out.isCopied ? `Copied ${a.what}` : `Couldn't copy: ${out.reason}`)
        return
      }
      case 'fill': {
        await $.prompt.fill({ text: a.text, mode: 'insert' })
        return
      }
      case 'gh-view': {
        const json = ['--json', 'number,title,state,url', '-R', a.repo]
        let out = await run($, 'gh', ['pr', 'view', String(a.number), ...json])
        if (out.exitCode !== 0) out = await run($, 'gh', ['issue', 'view', String(a.number), ...json])
        if (out.exitCode !== 0) {
          $.ui.toast(`gh: ${(out.stderr || 'not found').trim().split('\n')[0]}`)
          return
        }
        const v = JSON.parse(out.stdout) as { number: number; title: string; state: string }
        $.ui.toast(`${a.repo}#${v.number} · ${v.state.toLowerCase()} · ${v.title}`)
        return
      }
      case 'git-show': {
        if (!cwd || !/^[0-9a-f]{7,40}$/.test(a.sha)) return
        // git itself runs from home and reads the repo through -C, with
        // config that could start other programs (fsmonitor, diff drivers) off.
        const out = await run($, 'git', [
          '-C', cwd, '-c', 'core.fsmonitor=false',
          'show', '--no-ext-diff', '--no-textconv', '--shortstat', '--format=%h %s (%an, %ar)', a.sha,
        ])
        if (out.exitCode !== 0) {
          $.ui.toast(`git: ${out.stderr.trim().split('\n')[0] ?? 'unknown commit'}`)
          return
        }
        const lines = out.stdout.trim().split('\n').filter(Boolean)
        $.ui.toast(`${lines[0]}${lines.length > 1 ? ` · ${lines[lines.length - 1]!.trim()}` : ''}`)
        return
      }
      case 'show':
        await show($, a.key, a.label)
        return
    }
  } catch (err) {
    $.ui.toast(`ref-threads: ${String(err instanceof Error ? err.message : err).slice(0, 140)}`)
  }
}


const esc = (t: string) => t.replace(/[\\`*_[\]()<>#|]/g, m => `\\${m}`)
const CHIP_HREF = 'https://ref-threads.invalid/t/'

/**
 * One dim line under a message whose references repeat elsewhere:
 * `↔ CT101 also in #2 · #5`. The name is a link that opens the /refs pane
 * on that reference; nothing on the line scrolls the transcript.
 */
function chips($: EngineInterface, requestId: string, els: Els, row: RenderElement): RenderElement {
  const repeats = index.repeatsIn(requestId, cfg.min).slice(0, cfg.maxChips)
  if (repeats.length === 0) return row
  const { Box, Markdown } = els
  const hrefs = repeats.map((_, i) => `${CHIP_HREF}${i}`)
  const text = repeats
    .map((t, i) => {
      const others = t.rows.filter(r => r !== requestId).map(r => `#${index.numberOf(r)}`)
      const list = others.slice(0, 4).join(' · ') + (others.length > 4 ? ` +${others.length - 4}` : '')
      return `↔ [${esc(t.ref.label)}](${hrefs[i]}) also in ${list}`
    })
    .join('\u2003')
  return (
    <Box flexDirection="column">
      {row}
      <Markdown
        key="threads"
        dimColor
        text={text}
        pressableLinks={hrefs}
        onLinkPress={link => {
          const t = repeats[Number(link.href.slice(CHIP_HREF.length))]
          return t ? show($, t.ref.key, t.ref.label) : undefined
        }}
      />
    </Box>
  )
}

export const register: Register = (on, options) => {
  cfg.hosts = parseHostTable(String(options.hosts ?? ''))
  cfg.editor = String(options.editor || 'code')
  cfg.min = Math.max(2, Number(options.minMentions) || 2)
  cfg.maxChips = Math.max(1, Math.min(5, Number(options.maxChips) || 3))

  on('session.start', async ($, e, next) => {
    const out = await next(e)
    try {
      cwd = await $.session.cwd()
      sysname = (await $.session.machine()).sysname
      repo = githubRepoOf((await $.session.repo())?.remote)
    } catch {}
    await $.command.register({
      name: 'refs',
      description: 'List the references in this session by type; pick one to see where it came up',
    })
    return out
  })

  on('session.end', ($, e, next) => {
    if (e.reason === 'clear') {
      index.clear()
      parsed.clear()
      focus = undefined
    }
    return next(e)
  })

  on('command.run', { command: 'refs' }, async $ => {
    focus = undefined
    $.ui.invalidate('ui.render')
    await $.ui.open({ id: PANE, title: 'References' })
    const n = index.all().length
    return { text: n ? `References pane opened (${n} found so far).` : 'References pane opened.' }
  })

  // --- reference threads on transcript rows ---------------------------------

  // Only what you and Claude write counts: tool rows repeat the working
  // folder and file names on every call, which is noise, not a thread.
  on('ui.render', { component: 'UserMessage' }, async ($, e, next) => {
    const text = e.props.text
    const refs = refsOfRow(e.requestId, text, () => findRefs(text).filter(r => !isBackground(r)))
    if (index.record(e.requestId, e.component, refs, text)) bump($)
    return chips($, e.requestId, $.ui.resolve(e), await next(e))
  })

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    const text = e.props.text
    const refs = refsOfRow(e.requestId, text, () => findRefs(text).filter(r => !isBackground(r)))
    if (index.record(e.requestId, e.component, refs, text)) bump($)
    return chips($, e.requestId, $.ui.resolve(e), await next(e))
  })

  // --- right-click: go to the reference --------------------------------------

  on('ui.render', { component: 'ContextMenu' }, ($, e, next) => {
    const { link, selection, code, row } = e.props
    const texts: string[] = []
    if (link?.href) texts.push(link.href)
    if (selection?.text && selection.text.length <= 4000) texts.push(selection.text)
    if (code?.text && (!code.isBlock || code.text.length <= 400)) texts.push(code.text)

    const seen = new Set<string>()
    const refs: Ref[] = []
    for (const t of texts) {
      for (const r of findRefs(t, 6)) {
        if (!seen.has(r.key)) {
          seen.add(r.key)
          refs.push(r)
        }
      }
    }
    const fromRow = row?.requestId ?? selection?.requestId
    // Nothing under the pointer: offer the threads of the row itself.
    if (refs.length === 0 && fromRow) {
      refs.push(...index.repeatsIn(fromRow, cfg.min).slice(0, 2).map(t => t.ref))
    }
    if (refs.length === 0) return next(e)

    // Prefer the indexed spelling (it may know the line or the repo).
    const best = refs.map(r => {
      const known = index.get(r.key)?.ref
      if (!known) return r
      return {
        ...r,
        path: known.path ?? r.path,
        line: r.line ?? known.line,
        repo: r.repo ?? known.repo,
        sha: known.sha && r.sha && known.sha.length > r.sha.length ? known.sha : r.sha,
      }
    })
    const rows = menuRows(best, { index, fromRow, hosts: cfg.hosts, repo })
    if (rows.length === 0) return next(e)

    const { Box, Button, Link, Text } = $.ui.resolve(e)
    const draw = (r: MenuRow) =>
      r.href ? (
        <Link key={r.key} href={r.href}>
          {r.label}
        </Link>
      ) : (
        <Button key={r.key} onPress={() => act($, r.action!, e.surface)}>
          {r.label}
          {r.detail ? <Text dimColor>{r.detail}</Text> : null}
        </Button>
      )
    return <Box flexDirection="column">{rows.map(draw)}</Box>
  })

  // --- /refs pane --------------------------------------------------------------

  on('ui.render', { component: 'Pane', requestId: PANE }, ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const focused = focus ? index.get(focus) : undefined
    if (focused) {
      return (
        <Box flexDirection="column">
          <Text bold>
            {focused.ref.label} · {focused.rows.length} {focused.rows.length === 1 ? 'message' : 'messages'}
          </Text>
          {focused.rows.map(r => (
            <Box flexDirection="column" marginTop={1}>
              <Text dimColor>
                #{index.numberOf(r)} {index.kindOf(r) === 'UserMessage' ? 'you' : 'Claude'}
              </Text>
              <Text>{index.snippet(r, focused.ref)}</Text>
            </Box>
          ))}
          <Box marginTop={1}>
            <Button
              key="pane:all"
              onPress={() => {
                focus = undefined
                $.ui.invalidate('ui.render')
              }}
            >
              All references
            </Button>
          </Box>
        </Box>
      )
    }
    const groups = index.byType()
    const all = index.all().filter(t => !index.isNoise(t))
    const repeating = all.filter(t => t.rows.length >= cfg.min).length
    if (all.length === 0) {
      return (
        <Box flexDirection="column">
          <Text dimColor>No references yet. Paths, PRs, commits, links, session ids and CT/VM names in the chat show up here.</Text>
        </Box>
      )
    }
    return (
      <Box flexDirection="column">
        <Text dimColor>
          {all.length} references · {repeating} come up more than once · pick one to see where
        </Text>
        {TYPE_ORDER.filter(t => groups.has(t)).map(type => (
          <Box flexDirection="column" marginTop={1}>
            <Text bold>{TYPE_TITLE[type]}</Text>
            {groups
              .get(type)!
              .filter(t => !index.isNoise(t))
              .slice(0, 15)
              .map((t, i) => (
                <Button key={`pane:${type}:${i}`} onPress={() => show($, t.ref.key, t.ref.label)}>
                  {t.ref.label}
                  <Text dimColor>{t.rows.length > 1 ? ` ×${t.rows.length}` : ''}</Text>
                </Button>
              ))}
          </Box>
        ))}
      </Box>
    )
  })
}
