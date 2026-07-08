import { EffectComposer, SMAA, Bloom, Vignette, ChromaticAberration, N8AO } from '@react-three/postprocessing'

/* full stack: half-res AO → AA → bloom → CA → vignette.
   No MotionBlur in this postprocessing build — speed feel comes from the
   FOV kick (55→68) + vignette instead, which is far cheaper anyway. */
export default function Effects() {
  return (
    <EffectComposer multisampling={0}>
      <N8AO halfRes intensity={2.2} aoRadius={2.5} distanceFalloff={1} aoSamples={8} denoiseSamples={4} denoiseRadius={8} />
      <SMAA />
      <Bloom intensity={0.35} luminanceThreshold={0.9} mipmapBlur />
      <ChromaticAberration offset={[0.0003, 0.0003]} />
      <Vignette offset={0.18} darkness={0.5} />
    </EffectComposer>
  )
}
