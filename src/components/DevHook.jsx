import { useThree } from '@react-three/fiber'

/* dev-only: expose the r3f root so debug/ scripts can read renderer.info */
export default function DevHook() {
  const state = useThree()
  if (typeof window !== 'undefined') window.__three = state
  return null
}
