import { EffectComposer, SMAA, Bloom, Vignette, ChromaticAberration, N8AO } from '@react-three/postprocessing'

/* full stack: half-res AO → bloom → CA → vignette → AA (last so it smooths
   the edges bloom/CA introduce). N8AO is the most expensive pass by far, so it
   runs at trimmed sample counts — the half-res buffer hides the lower quality.
   No MotionBlur in this postprocessing build — speed feel comes from the
   FOV kick (55→68) + vignette instead, which is far cheaper anyway. */
export default function Effects({ quality = 'high' }) {
  // LOW (auto-picked when the frame rate sags, or V): AO/bloom/CA are the
  // per-pixel passes that sink integrated GPUs — keep only vignette + AA
  if (quality === 'low') {
    return (
      <EffectComposer multisampling={0}>
        <Vignette offset={0.18} darkness={0.5} />
        <SMAA />
      </EffectComposer>
    )
  }
  return (
    <EffectComposer multisampling={0}>
      <N8AO halfRes intensity={2.0} aoRadius={2.2} distanceFalloff={1} aoSamples={4} denoiseSamples={2} denoiseRadius={6} />
      <Bloom intensity={0.35} luminanceThreshold={0.9} mipmapBlur />
      <ChromaticAberration offset={[0.0003, 0.0003]} />
      <Vignette offset={0.18} darkness={0.5} />
      <SMAA />
    </EffectComposer>
  )
}
