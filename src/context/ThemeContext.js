import { createContext, useContext } from 'react'

// Context object + hook, kept apart from ThemeProvider.jsx so that file
// exports only a component (what React Fast Refresh needs).
export const ThemeContext = createContext(null)

export function useTheme() {
  return useContext(ThemeContext)
}
