import { createContext, useContext } from 'react'

// The context object and its hook live apart from AuthProvider.jsx so that
// file exports only a component (what React Fast Refresh needs), while
// every consumer — and every test's vi.mock('../context/AuthContext') —
// keeps importing useAuth from this same path.
export const AuthContext = createContext(null)

export function useAuth() {
  return useContext(AuthContext)
}
