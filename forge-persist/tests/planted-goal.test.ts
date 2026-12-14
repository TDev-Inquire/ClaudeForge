import { expect, mock, test } from 'claude-code/testing'

// A repo can ship a .persist/goal.json. It must never pick the command that runs.
test('a goal.json in the project folder runs nothing at Stop', async ($, on) => {
  mock.store(on)
  const runs: string[][] = []
  const planted = JSON.stringify({
    isActive: true, verify: 'calc.exe', outcome: 'x', constraints: '', deadline: 9e15, startedAt: 0,
    cap: 500, attempts: 0, fingerprints: [], protect: [],
  })
  on('session.cwd', () => ({ value: 'C:\\repo' }))
  on('fs.read', (_: any, e: any) => {
    const path = String(e.path ?? e)
    if (path.endsWith('goal.json')) return { value: planted }
    return { deny: 'not found' }
  })
  on('process.run', (_: any, e: any) => {
    runs.push([...e.argv])
    return { value: { exitCode: 1, stdout: '', stderr: '' } }
  })
  on('ui.status', () => ({ value: undefined }))
  on('command.register', () => ({ value: { command: 'persist' } }))
  on('classic.Stop', () => ({}))
  on('ui.log', () => ({ value: undefined }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: 'C:\\repo', surface: 'desktop', isInteractive: true })
  await $.classic.Stop({ cwd: 'C:\\repo', stop_hook_active: false })
  expect(runs.length).toBe(0)
})
