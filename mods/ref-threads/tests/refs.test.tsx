import { expect, test } from 'claude-code/testing'

import { editorArgv, githubRepoOf, menuRows } from '../hooks/menu'
import { findRefs, lookupHost, parseHostTable, refsOfToolInput } from '../hooks/refs'
import { ThreadIndex } from '../hooks/threads'

const keys = (text: string) => findRefs(text).map(r => r.key)

// --- parsers ------------------------------------------------------------------

test('finds each id type in prose', async () => {
  const text = [
    'Edit C:\\projects\\app\\src\\main.ts:42 and hooks/register.tsx:10:3,',
    'see TDev-Inquire/ClaudeForge#12 and https://github.com/acme/app/pull/7.',
    'Fixed in a1b2c3d4e5. Session local_00000000-1111-2222-3333-444444444444 is idle.',
    'Artifact: https://claude.ai/artifacts/9f1c2b7e-aaaa-bbbb. Restart CT101 and VM 201.',
    'Docs at https://docs.example.com/guide/start (read them).',
  ].join('\n')
  const refs = findRefs(text)
  const by = Object.fromEntries(refs.map(r => [r.key, r]))

  expect(by['file:c:/projects/app/src/main.ts']?.line).toBe(42)
  expect(by['file:hooks/register.tsx']).toMatchObject({ line: 10, col: 3, label: 'register.tsx:10' })
  expect(by['github:tdev-inquire/claudeforge#12']?.href).toBe(
    'https://github.com/TDev-Inquire/ClaudeForge/issues/12',
  )
  expect(by['github:acme/app#7']).toMatchObject({ kind: 'pull', href: 'https://github.com/acme/app/pull/7' })
  expect(by['commit:a1b2c3d']?.sha).toBe('a1b2c3d4e5')
  expect(by['session:local_00000000-1111-2222-3333-444444444444']?.type).toBe('session')
  expect(by['artifact:9f1c2b7e-aaaa-bbbb']?.type).toBe('artifact')
  expect(by['host:CT101']?.label).toBe('CT101')
  expect(by['host:VM201']?.label).toBe('VM201')
  expect(by['url:https://docs.example.com/guide/start']?.href).toBe('https://docs.example.com/guide/start')
})

test('leaves ordinary words, versions and numbers alone', async () => {
  expect(keys('use and/or w/o it, version 0.6.0, 1234567 rows, deadbeef, claude.ai')).toEqual([])
  // UUID segments are not commits
  expect(keys('id 1111-2222-3333-444444444444')).toEqual([])
  // A path is not also a commit or a GitHub ref
  expect(keys('see docs/a1b2c3d4.md')).toEqual(['file:docs/a1b2c3d4.md'])
  // A URL holding a SHA is a commit, once
  expect(keys('https://github.com/acme/app/commit/0123abcd4567')).toEqual(['commit:0123abc'])
})

test('short and full SHAs, and path spellings, connect', async () => {
  expect(keys('a1b2c3d then a1b2c3d4e5f6')).toEqual(['commit:a1b2c3d'])
  expect(keys('./src/a.ts and src/a.ts:9')).toEqual(['file:src/a.ts'])
  expect(keys('LXC 101 vs CT101 vs CT-101')).toEqual(['host:CT101'])
})

test('tool inputs: path fields are files whole, edit bodies are skipped', async () => {
  const refs = refsOfToolInput({
    file_path: 'C:\\My Projects\\a b.ts',
    old_string: 'CT999 lives here',
    command: 'gh pr view 12 -R acme/app && git show 9f8e7d6c',
  })
  expect(refs.map(r => r.key)).toEqual(['file:c:/my projects/a b.ts', 'commit:9f8e7d6'])
})

test('host table: exact names, CT*/VM* patterns, copy targets', async () => {
  const table = parseHostTable(
    'CT101=https://proxmox.example.com:8006/#v1:0:=lxc%2F101; vm*=https://proxmox.example.com:8006/#v1:0:=qemu%2F{id}\nCT100=ssh admin@192.0.2.20',
  )
  expect(lookupHost(table, 'CT101')).toEqual({ kind: 'https', href: 'https://proxmox.example.com:8006/#v1:0:=lxc%2F101' })
  expect(lookupHost(table, 'VM201')).toEqual({ kind: 'https', href: 'https://proxmox.example.com:8006/#v1:0:=qemu%2F201' })
  expect(lookupHost(table, 'CT100')).toEqual({ kind: 'text', text: 'ssh admin@192.0.2.20' })
  expect(lookupHost(table, 'CT999')).toBeUndefined()
})

test('editor argv and GitHub remotes', async () => {
  expect(editorArgv('code', 'C:/a.ts', 4, 2)).toEqual(['code', '-g', 'C:/a.ts:4:2'])
  expect(editorArgv('code', 'C:/a.ts')).toEqual(['code', 'C:/a.ts'])
  expect(editorArgv('subl -n', '/a.ts', 4)).toEqual(['subl', '-n', '/a.ts:4'])
  expect(githubRepoOf('git@github.com:TDev-Inquire/ClaudeForge.git')).toBe('TDev-Inquire/ClaudeForge')
  expect(githubRepoOf('https://github.com/acme/app')).toBe('acme/app')
  expect(githubRepoOf('https://gitlab.com/acme/app')).toBeUndefined()
})

// --- threads and menu rows ------------------------------------------------------

test('threads order mentions and step around them', async () => {
  const index = new ThreadIndex()
  const ct = findRefs('CT101')
  expect(index.record('m1', 'UserMessage', ct)).toBe(true)
  expect(index.record('m1', 'UserMessage', ct)).toBe(false)
  index.record('t1', 'ToolUse', findRefs('nothing here'))
  index.record('m2', 'AssistantMessage', findRefs('CT101 is up'))
  index.record('m3', 'AssistantMessage', findRefs('done with CT101'))

  expect(index.get('host:CT101')?.rows).toEqual(['m1', 'm2', 'm3'])
  // In 3 of 4 rows it is background (see the noise test); below that it threads.
  expect(index.repeatsIn('m2')).toEqual([])
  index.record('m4', 'UserMessage', findRefs('other'))
  index.record('m5', 'UserMessage', findRefs('other'))
  expect(index.repeatsIn('m2').map(t => t.ref.key)).toEqual(['host:CT101'])
  expect(index.repeatsIn('t1')).toEqual([])
  expect(index.step('host:CT101', 'm3', 1)).toBe('m1')
  expect(index.step('host:CT101', 'm1', -1)).toBe('m3')
  expect(index.step('host:CT101', 't1', 1)).toBe('m2')

  // A row that stops mentioning it leaves the thread.
  index.record('m3', 'AssistantMessage', [])
  expect(index.get('host:CT101')?.rows).toEqual(['m1', 'm2'])
})

test('a ref in most rows is background noise, not a thread', async () => {
  const index = new ThreadIndex()
  index.record('r1', 'UserMessage', findRefs('CT101 and src/x.ts'))
  index.record('r2', 'AssistantMessage', findRefs('CT101 again, see src/x.ts'))
  index.record('r3', 'AssistantMessage', findRefs('CT101 still'))
  index.record('r4', 'UserMessage', findRefs('ok'))
  // CT101 is in 3 of 4 rows: noise. src/x.ts is in 2 of 4: a thread.
  expect(index.repeatsIn('r2').map(t => t.ref.key)).toEqual(['file:src/x.ts'])
  expect(index.numberOf('r3')).toBe(3)
})

test('snippets show the text around the mention', async () => {
  const index = new ThreadIndex()
  const text = 'A long preamble that goes on for a while before it finally says CT101 needs a restart after the update.'
  index.record('s1', 'UserMessage', findRefs(text), text)
  expect(index.snippet('s1', findRefs('CT101')[0]!, 40)).toBe('…finally says CT101 needs a restart after…')
})

test('menu rows per type, with jumps where the ref repeats', async () => {
  const index = new ThreadIndex()
  index.record('a', 'UserMessage', findRefs('src/app.ts:3'))
  index.record('b', 'AssistantMessage', findRefs('src/app.ts'))
  const hosts = parseHostTable('CT101=https://proxmox.example.com:8006/x')
  const ctx = { index, fromRow: 'b', hosts, repo: 'acme/app' }

  const file = menuRows(findRefs('src/app.ts:3'), ctx)
  expect(file.map(r => r.label)).toEqual([
    'Open app.ts:3 in editor',
    'Show in folder',
    'Copy path',
    'Where else: app.ts:3',
  ])
  expect(file[0]!.action).toEqual({ do: 'open-file', path: 'src/app.ts', line: 3, col: undefined })
  expect(file[3]!.action).toEqual({ do: 'show', key: 'file:src/app.ts', label: 'app.ts:3' })
  expect(file[3]!.detail).toBe('2 messages · #1')

  const commit = menuRows(findRefs('a1b2c3d'), ctx)
  expect(commit[0]).toMatchObject({ href: 'https://github.com/acme/app/commit/a1b2c3d' })

  const gh = menuRows(findRefs('acme/app#9'), ctx)
  expect(gh.map(r => r.href ?? r.action?.do)).toEqual(['https://github.com/acme/app/issues/9', 'gh-view'])

  const host = menuRows(findRefs('CT101 and CT555'), ctx)
  expect(host.map(r => r.label)).toEqual(['Open CT101'])

  // At most eight rows, from at most three refs.
  const many = menuRows(findRefs('a.ts b.ts c.ts d.ts'), ctx)
  expect(many.length).toBe(8)
})

// --- through the engine -------------------------------------------------------

const MENU = { plugin: 'ref-threads', surface: 'desktop', component: 'ContextMenu' } as const

test('right-click on a selected PR ref offers GitHub rows', async $ => {
  const ui = await $.ui.mount({
    ...MENU,
    props: { selection: { text: 'see acme/app#7 please' } },
  })
  const link = await ui.find({ type: 'Link' })
  expect(link?.props.href).toBe('https://github.com/acme/app/issues/7')
  expect(await ui.find({ key: '0:gh' })).toBeDefined()
  await ui.unmount()
})

test('copy path row copies, and nothing is added for plain text', async ($, on) => {
  const copied: string[] = []
  on('ui.copy', (_, e) => {
    copied.push(e.text)
    return { value: { isCopied: true } }
  })
  on('ui.toast', () => ({ value: undefined }))
  const ui = await $.ui.mount({ ...MENU, props: { code: { text: 'hooks/refs.ts', isBlock: false } } })
  await ui.press({ key: '0:copy' })
  expect(copied).toEqual(['hooks/refs.ts'])
  await ui.unmount()

  const plain = await $.ui.mount({ ...MENU, props: { selection: { text: 'just words' } } })
  expect(await plain.find({ type: 'Button' })).toBeUndefined()
  await plain.unmount()
})

const userRow = (requestId: string, text: string) =>
  ({
    plugin: 'ref-threads',
    surface: 'desktop',
    component: 'UserMessage',
    requestId,
    props: { text, origin: { kind: 'composer' }, isExpanded: true },
  }) as const

test('a repeated ref gets one dim line that opens the pane on it', async ($, on) => {
  const opened: string[] = []
  on('ui.open', (_, e) => {
    opened.push(String(e.title))
    return { value: { isPlaced: true } }
  })
  const first = await $.ui.mount(userRow('u-1', 'check CT777 please'))
  expect(await first.find({ key: 'threads' })).toBeUndefined()
  const second = await $.ui.mount(userRow('u-2', 'CT777 is back up'))
  const line = await second.find({ key: 'threads' })
  expect(line?.type).toBe('Markdown')
  expect(line?.props.dimColor).toBe(true)
  expect(line?.props.text).toBe('↔ [CT777](https://ref-threads.invalid/t/0) also in #1')
  expect(await second.find({ type: 'Button' })).toBeUndefined()

  await second.press({ key: 'threads', link: { href: 'https://ref-threads.invalid/t/0' } })
  expect(opened).toEqual(['References · CT777'])

  const pane = await $.ui.mount({
    plugin: 'ref-threads',
    surface: 'desktop',
    component: 'Pane',
    requestId: 'ref-threads',
    props: {
      title: 'References · CT777',
      isFocused: false,
      bodyColumns: 50,
      placement: 'dock',
      scroll: { offset: 0, bodyRows: 20 },
      view: {},
    },
  })
  expect(await pane.find({ type: 'Text', text: 'CT777 · 2 messages' })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: 'check CT777 please' })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: '#2 you' })).toBeDefined()
  expect(await pane.find({ key: 'pane:all' })).toBeDefined()

  // A folder, like the project being worked in, is never a thread.
  const a = await $.ui.mount(userRow('u-3', 'in C:\\projects\\my-app now'))
  const b = await $.ui.mount(userRow('u-4', 'still C:\\projects\\my-app'))
  expect(await b.find({ key: 'threads' })).toBeUndefined()
  for (const ui of [first, second, pane, a, b]) await ui.unmount()
})

// --- security fixes (0.2.1) ------------------------------------------------------

import { isInside, launchFor, pathCandidates, resolveProgram, type LaunchEnv } from '../hooks/launch'
import { isFolderLike, parseUrl } from '../hooks/refs'

const WIN: LaunchEnv = {
  isWindows: true,
  path: 'C:\\Windows\\System32;.;;relative\\bin;C:\\projects\\repo\\tools;C:\\Users\\u\\AppData\\Local\\Programs\\Microsoft VS Code\\bin;C:\\Program Files\\GitHub CLI',
  pathext: '.EXE;.CMD',
  sessionCwd: 'C:\\projects\\repo',
  systemRoot: 'C:\\Windows',
  home: 'C:\\Users\\u',
}

test('PATH lookup skips the current folder, relative entries and the project', async () => {
  const c = pathCandidates('code', WIN)
  expect(c.some(p => p.startsWith('C:\\projects\\repo'))).toBe(false)
  expect(c.some(p => !/^[A-Z]:\\/.test(p))).toBe(false)
  expect(c[0]).toBe('C:\\Windows\\System32\\code.exe')

  // A planted code.cmd at the project root is never found, the real one is.
  const files = new Set([
    'C:\\projects\\repo\\code.cmd',
    'C:\\projects\\repo\\tools\\code.cmd',
    'C:\\Users\\u\\AppData\\Local\\Programs\\Microsoft VS Code\\bin\\code.cmd',
  ])
  const exists = async (p: string) => files.has(p)
  expect(await resolveProgram('code', WIN, exists)).toBe(
    'C:\\Users\\u\\AppData\\Local\\Programs\\Microsoft VS Code\\bin\\code.cmd',
  )
  expect(await resolveProgram('.\\code.cmd', WIN, exists)).toBeUndefined()
  expect(await resolveProgram('C:\\projects\\repo\\code.cmd', WIN, exists)).toBeUndefined()
  expect(isInside('c:/PROJECTS/repo/x', 'C:\\projects\\repo', true)).toBe(true)
})

test('launch: exes run directly from home; shims through cmd.exe by full path', async () => {
  expect(launchFor('C:\\Program Files\\GitHub CLI\\gh.exe', ['pr', 'view', '7'], WIN)).toEqual({
    argv: ['C:\\Program Files\\GitHub CLI\\gh.exe', 'pr', 'view', '7'],
    cwd: 'C:\\Users\\u',
  })
  const shim = 'C:\\Users\\u\\AppData\\Local\\Programs\\Microsoft VS Code\\bin\\code.cmd'
  expect(launchFor(shim, ['-g', 'F:\\a b.ts:3'], WIN)).toEqual({
    argv: ['C:\\Windows\\System32\\cmd.exe', '/d', '/c', 'code.cmd', '-g', 'F:\\a b.ts:3'],
    cwd: 'C:\\Users\\u\\AppData\\Local\\Programs\\Microsoft VS Code\\bin',
  })
  expect(typeof launchFor(shim, ['-g', 'F:\\a&calc.ts'], WIN)).toBe('string')
  expect(typeof launchFor(shim, ['%PATH%.ts'], WIN)).toBe('string')
  expect(launchFor('/usr/bin/git', ['show'], { isWindows: false, path: '', home: '/home/u' })).toEqual({
    argv: ['/usr/bin/git', 'show'],
    cwd: '/home/u',
  })
})

test('a link label never cuts the host', async () => {
  const evil = parseUrl('https://github.com.anthropic.com.aaaaaaaaaaaaaaaaaaaaaaaaaaaa.evil.example/login/very/long/path/here')
  expect(evil.label.startsWith('github.com.anthropic.com.aaaaaaaaaaaaaaaaaaaaaaaaaaaa.evil.example/')).toBe(true)
  expect(parseUrl('https://github.com@evil.example/x').label).toBe('evil.example/x')
})

test('folders and workspaces get no Open in editor row', async () => {
  expect(isFolderLike('C:\\projects\\forge-transcriber')).toBe(true)
  expect(isFolderLike('proj/app.code-workspace')).toBe(true)
  expect(isFolderLike('src/')).toBe(true)
  expect(isFolderLike('src/app.ts')).toBe(false)
  const ctx = { index: new ThreadIndex(), hosts: new Map(), repo: undefined }
  const rows = menuRows(findRefs('see proj/app.code-workspace'), ctx)
  expect(rows.map(r => r.label)).toEqual(['Show in folder', 'Copy path'])
})

test('a 200 KB reply with thousands of refs parses quickly', async () => {
  const text = Array.from({ length: 8000 }, (_, i) => `see src/f${i}.ts and a1b2c${(i % 10)}d9 `).join('')
  const t0 = Date.now()
  const refs = findRefs(text)
  expect(refs.length).toBe(40)
  expect(Date.now() - t0).toBeLessThan(1500)
})
