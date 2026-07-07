import puppeteer from 'puppeteer-core'
const b = await puppeteer.launch({
  executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless: 'new', args: ['--enable-gpu'],
})
const p = await b.newPage()
const info = await p.evaluate(() => {
  const gl = document.createElement('canvas').getContext('webgl2')
  const ext = gl.getExtension('WEBGL_debug_renderer_info')
  return gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)
})
console.log('RENDERER:', info)
await b.close()
