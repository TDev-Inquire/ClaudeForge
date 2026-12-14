import { expect, mock, test } from 'claude-code/testing'

// See-through runs a PowerShell script, so the first use asks; Cancel must not run it.
async function boot($: any, on: any, answer: string) {
  mock.store(on)
  const runs: string[][] = []
  const asked: string[] = []
  on('command.register', () => ({ value: { command: 'themes' } }))
  on('theme.set', () => ({ value: { isDrawn: true, requestId: 'r' } }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('process.run', (_: any, e: any) => {
    runs.push([...e.argv])
    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })
  on('tool.call', (_: any, e: any) => {
    if (e.tool !== 'AskUserQuestion') return undefined
    asked.push(String(e.questions?.[0]?.question ?? ''))
    const q = e.questions[0].question
    return { result: { questions: e.questions, answers: { [q]: answer } }, text: `"${q}"="${answer}"` }
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  return { runs, asked }
}

test('Cancel leaves see-through off and runs nothing', async ($, on) => {
  const { runs, asked } = await boot($, on, 'Cancel')
  const out = await $.command.run({ command: 'themes', args: 'fade 80' })
  expect(asked.length).toBe(1)
  expect(asked[0]).toContain('PowerShell')
  expect(out.text).toBe('See-through left off.')
  expect(runs.length).toBe(0)
})

test('Accepting runs the script once and does not ask again', async ($, on) => {
  const { runs, asked } = await boot($, on, 'Turn on see-through')
  await $.command.run({ command: 'themes', args: 'fade 80' })
  await $.command.run({ command: 'themes', args: 'fade 70' })
  expect(asked.length).toBe(1)
  expect(runs.length).toBe(2)
  expect(runs[0]!.join(' ')).toContain('claude-glass.ps1')
})
