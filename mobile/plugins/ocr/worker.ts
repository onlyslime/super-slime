// Executed in a dedicated classic Worker, immediately after the unmodified,
// hash-verified TesseractCore script. All job data crosses via structured clone.
export const bootstrap = `
;(() => {
  let core, api, active = false, busy = false
  const expected = { chi_sim: 2471033, eng: 5199098 }
  async function model(name, file) {
    const bytes = new Uint8Array(expected[name])
    const reader = file.stream().pipeThrough(new DecompressionStream('gzip')).getReader()
    let position = 0
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        if (position + value.length > bytes.length) throw Error('model')
        bytes.set(value, position)
        position += value.length
      }
    } finally {
      await reader.cancel().catch(() => {})
      reader.releaseLock()
    }
    if (position !== bytes.length) throw Error('model')
    core.FS.writeFile('/' + name + '.traineddata', bytes)
  }
  async function init(data) {
    const wasmBinary = new Uint8Array(await data.wasm.arrayBuffer())
    core = await TesseractCore({
      wasmBinary, print() {}, printErr() {},
      TesseractProgress(p) {
        if (active && Number.isFinite(p)) self.postMessage({ type: 'progress', value: p })
      }
    })
    const names = ['chi_sim', 'eng'].filter(name => data.models[name])
    for (const name of names) await model(name, data.models[name])
    api = new core.TessBaseAPI()
    if (!names.length || api.Init(null, names.join('+'), 1, null) !== 0) throw Error('model')
    api.SetPageSegMode(data.psm)
    for (const name of names) core.FS.unlink('/' + name + '.traineddata')
    return {}
  }
  async function scan(data) {
    if (!api) throw Error('model')
    const bytes = new Uint8Array(await data.png.arrayBuffer())
    core.FS.writeFile('/input', bytes)
    try {
      if (api.SetImageFile(1, 0) === 1) throw Error('image')
      api.SetSourceResolution(data.dpi)
      active = true
      if (api.Recognize(null) !== 0) throw Error('image')
      const text = api.GetUTF8Text()
      if (text.length > 100000) throw Error('text')
      return { text, confidence: api.MeanTextConf() }
    } finally {
      active = false
      api.Clear()
      core.FS.unlink('/input')
    }
  }
  function close() {
    if (api) { api.End(); core.destroy(api); api = undefined }
    core = undefined
    return {}
  }
  self.onmessage = async ({ data }) => {
    if (busy) { self.postMessage({ type: 'error', reason: 'busy' }); return }
    busy = true
    try {
      const value = data.type === 'init' ? await init(data) : data.type === 'scan' ? await scan(data) : close()
      self.postMessage({ type: 'ok', ...value })
    } catch (error) {
      const local = ['model', 'image', 'text'].includes(error?.message)
      self.postMessage({ type: 'error', reason: local ? error.message : data.type })
    } finally { busy = false }
  }
})()
`
