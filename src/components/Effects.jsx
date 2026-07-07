import { EffectComposer, Bloom, SMAA } from '@react-three/postprocessing'

export default function Effects() {
  return (
    <EffectComposer multisampling={0}>
      <SMAA />
      <Bloom intensity={0.12} luminanceThreshold={1.0} mipmapBlur />
    </EffectComposer>
  )
}
