import type { Register, ThemeSetArgs } from 'claude-code'

import { problems, theme } from './palette'
import { SCENE } from './scene'

const BASE: ThemeSetArgs = {
  colors: theme,
  backdrop: { scene: 'synthwave', glass: { blur: 18, opacity: 0.7 } },
}

const LOOK: ThemeSetArgs = {
  ...BASE,
  style: {
    UserMessage: {
      radius: 14,
      borderColor: '#ff3fa4',
      borderWidth: 1,
      shadow: { x: 0, y: 0, blur: 14, color: '#ff3fa466' },
      paddingX: 14,
      paddingY: 10,
    },
    AssistantMessage: {
      radius: 14,
      borderColor: '#29d3ff',
      borderWidth: 1,
      shadow: { x: 0, y: 0, blur: 12, color: '#29d3ff40' },
      paddingX: 14,
      paddingY: 10,
    },
    Heading: { fontWeight: 'bold', letterSpacing: 1 },
    ToolUse: { radius: 8, borderColor: '#7a4fbf', borderWidth: 1, paddingX: 8 },
  },
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const unpainted = problems.find(line => line.startsWith("Desktop won't paint"))
    if (unpainted !== undefined) {
      $.ui.toast(`Synthwave: ${unpainted}`)
    }
    let set
    try {
      set = await $.theme.set(LOOK)
    } catch (error) {
      // An older build without `style` support: fall back to colors + scene.
      $.ui.log(String(error))
      set = await $.theme.set(BASE)
    }
    if (!set.isDrawn) {
      $.ui.log(`Synthwave not drawn: ${set.reason}`)
    }
    return next(e)
  })

  on('ui.render', { component: 'Backdrop' }, ($, e, next) => {
    if (e.surface !== 'desktop' && e.surface !== 'mobile') {
      return next(e)
    }
    const { Svg } = $.ui.resolve(e)
    return <Svg source={SCENE} alt="A neon synthwave sunset over a rolling grid" isInteractive />
  })
}
