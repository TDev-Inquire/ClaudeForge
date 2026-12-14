import { expect, test } from 'claude-code/testing'

import { isEcho, remember } from './echo'

const SAID = [
  'Sure, I ran the tests.',
  'Three of them fail, all in the parser.',
  'The problem is that empty input returns null instead of an empty list.',
]

test('a transcript of what Claude just said is an echo', async () => {
  expect(isEcho('three of them fail all in the parser', SAID)).toBe(true)
  // Whisper's own punctuation and a dropped word still count
  expect(isEcho('The problem is empty input returns null instead of an empty list', SAID)).toBe(true)
  // a short whole sentence of Claude's
  expect(isEcho('Sure.', ['Sure.'])).toBe(true)
})

test("the person's own words are not an echo", async () => {
  expect(isEcho('can you fix the parser then', SAID)).toBe(false)
  expect(isEcho('stop', SAID)).toBe(false)
  expect(isEcho('yes', SAID)).toBe(false)
  expect(isEcho('run the tests again please', SAID)).toBe(false)
  expect(isEcho('three of them fail', [])).toBe(false)
})

test('only the last sentences are remembered', async () => {
  let kept: string[] = []
  for (let i = 0; i < 50; i++) kept = remember(kept, `sentence ${i}`)
  expect(kept.length).toBe(40)
  expect(kept[0]).toBe('sentence 10')
})
