// Starting host programs (editor, git, gh, explorer) without letting the
// session's folder supply them. A cloned repo can hold `code.bat`, `git.exe`
// or `gh.cmd` at its root, and cmd.exe and libuv both look in the current
// folder before PATH. So:
//   - every program is resolved to an absolute path through PATH, skipping
//     empty or relative entries and anything inside the session folder;
//   - children run in a safe folder (the user's home), never the session's;
//   - a .cmd/.bat shim runs through cmd.exe by its full path, from the shim's
//     own folder, with arguments cmd could expand or split refused.
// Pure functions: the caller supplies `exists` and the environment.

export type LaunchEnv = {
  isWindows: boolean
  /** PATH as the session sees it. */
  path: string
  /** PATHEXT on Windows; ignored elsewhere. */
  pathext?: string
  /** The session's folder: nothing under it is ever run. */
  sessionCwd?: string
  /** %SystemRoot%, for cmd.exe and explorer.exe. */
  systemRoot?: string
  /** Where children run: the user's home. */
  home?: string
}

export type Launch = { argv: string[]; cwd: string }

const norm = (p: string, win: boolean) => {
  const s = p.replace(/\\/g, '/').replace(/\/+$/, '')
  return win ? s.toLowerCase() : s
}

export function isAbsolutePath(p: string, win: boolean): boolean {
  return win ? /^[A-Za-z]:[\\/]/.test(p) : p.startsWith('/')
}

/** True when `p` is `dir` or lies inside it. */
export function isInside(p: string, dir: string | undefined, win: boolean): boolean {
  if (!dir) return false
  const a = norm(p, win)
  const b = norm(dir, win)
  return a === b || a.startsWith(`${b}/`)
}

/** The files PATH would offer for `name`, in order, minus unsafe folders. */
export function pathCandidates(name: string, env: LaunchEnv): string[] {
  const win = env.isWindows
  const sep = win ? '\\' : '/'
  const exts = win
    ? /\.[A-Za-z0-9]+$/.test(name)
      ? ['']
      : (env.pathext || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean).map(e => e.toLowerCase())
    : ['']
  const out: string[] = []
  for (const raw of env.path.split(win ? ';' : ':')) {
    const dir = raw.trim().replace(/^"|"$/g, '')
    if (!dir || !isAbsolutePath(dir, win) || isInside(dir, env.sessionCwd, win)) continue
    for (const ext of exts) out.push(`${dir.replace(/[\\/]+$/, '')}${sep}${name}${ext}`)
  }
  return out
}

/**
 * The absolute file to run for `name`: itself when absolute (and outside the
 * session folder), else the first PATH hit. Undefined when none is safe.
 */
export async function resolveProgram(
  name: string,
  env: LaunchEnv,
  exists: (p: string) => Promise<boolean>,
): Promise<string | undefined> {
  const win = env.isWindows
  if (isAbsolutePath(name, win)) {
    return !isInside(name, env.sessionCwd, win) && (await exists(name)) ? name : undefined
  }
  // A bare name only: "./code" or "sub/code" would be relative to a folder.
  if (/[\\/]/.test(name)) return undefined
  for (const c of pathCandidates(name, env)) {
    if (await exists(c)) return c
  }
  return undefined
}

/** Characters cmd.exe expands or splits on even inside quotes. */
const CMD_UNSAFE = /[&|<>^%!"\r\n]/

/** The argv and folder to start a resolved program with its arguments. */
export function launchFor(program: string, args: readonly string[], env: LaunchEnv): Launch | string {
  const safeCwd = env.home || env.systemRoot || (env.isWindows ? 'C:\\' : '/')
  if (!env.isWindows || !/\.(cmd|bat)$/i.test(program)) {
    return { argv: [program, ...args], cwd: safeCwd }
  }
  // A shim: cmd /d /c <shim name> <args>, run from the shim's own folder, so
  // the one file cmd can find there is the one we resolved. The command line
  // must not start with a quote (cmd would strip quotes), so the name is bare.
  const slash = Math.max(program.lastIndexOf('\\'), program.lastIndexOf('/'))
  const dir = program.slice(0, slash)
  const file = program.slice(slash + 1)
  if (/\s/.test(file) || CMD_UNSAFE.test(file)) return `can't run ${file} safely through cmd`
  const bad = args.find(a => CMD_UNSAFE.test(a))
  if (bad !== undefined) return `refused to pass ${JSON.stringify(bad)} through cmd`
  const cmd = `${(env.systemRoot || 'C:\\Windows').replace(/[\\/]+$/, '')}\\System32\\cmd.exe`
  return { argv: [cmd, '/d', '/c', file, ...args], cwd: dir }
}
