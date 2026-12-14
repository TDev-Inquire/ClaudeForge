import { expect, mock, test } from 'claude-code/testing'

test('opens in Nightforge, and /themes lumen switches and remembers', async ($, on) => {
  mock.store(on)
  const sets: string[] = []
  const statuses: (string | undefined)[] = []
  on('command.register', () => ({ value: { command: 'themes' } }))
  on('theme.set', (_, e) => {
    sets.push(String(e.colors?.label))
    return { value: { isDrawn: true, requestId: 'r' } }
  })
  on('ui.log', () => ({ value: undefined }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('ui.status', (_, e) => {
    statuses.push(e.text)
    return { value: undefined }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(sets.at(-1)).toBe('ClaudeForge Nightforge')
  expect(statuses.at(-1)).toBe('◆ Nightforge · claude-opus-5-5')

  const out = await $.command.run({ command: 'themes', args: 'lumen' })
  expect(out.text).toContain('Lumen')
  expect(sets.at(-1)).toBe('ClaudeForge Lumen')

  const next = await $.command.run({ command: 'themes', args: 'next' })
  expect(next.text).toContain('Daybreak')
})
