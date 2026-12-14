import { makeColors } from './make-colors.js'

// Neon pink + cyan on deep violet by night; sunset pastels by day.
export const { theme, problems } = makeColors({
  label: 'Synthwave',
  id: 'claudeforge-synthwave',
  roles: { accent: '#ff3fa4', danger: '#ff4d6d', success: '#39e6b0', warning: '#ffb547', pro: '#29d3ff' },
  light: {
    gray: {
      anchors: {
        'surface-0': '#f1e4fa',
        'surface-1': '#f6ecfc',
        'surface-2': '#fbf5fe',
        'text-primary': '#22103a',
        'text-secondary': '#46305f',
        'text-muted': '#5f4878',
      },
    },
  },
  dark: {
    gray: {
      anchors: {
        'surface-0': '#120822',
        'surface-1': '#190d2e',
        'surface-2': '#20123a',
        'surface-3': '#271742',
        'text-primary': '#f7ecff',
        'text-secondary': '#d7c4ef',
        'text-muted': '#b39dd2',
      },
    },
  },
  codeTheme: { dark: 'dracula' },
})

// Message bubble colors per mode (makeColors doesn't take these).
const inputs = (theme as { inputs?: Record<'light' | 'dark', Record<string, string>> }).inputs
if (inputs) {
  Object.assign(inputs.dark, {
    'bg-user-message': '#2c1048',
    'text-user-message': '#fdeaff',
    'bg-assistant-message': '#160b29',
    'text-assistant-message': '#f2e6ff',
  })
  Object.assign(inputs.light, {
    'bg-user-message': '#ffe2f3',
    'text-user-message': '#2a0f3d',
    'bg-assistant-message': '#fbf5fe',
    'text-assistant-message': '#22103a',
  })
}

