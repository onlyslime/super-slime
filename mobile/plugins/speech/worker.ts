// A single-use dedicated worker. The only import is the verified upstream
// Emscripten glue. No user-provided text or filename enters the module source.
export const workerCode = `
self.onmessage = async ({ data }) => {
  self.onmessage = null
  let phase = 'init'
  try {
    const { samples, language, binary, model } = data
    if (!(samples instanceof Float32Array) || samples.length < 16000 || samples.length > 480000 ||
        !(binary instanceof ArrayBuffer) || binary.byteLength !== 4732910 ||
        !(model instanceof ArrayBuffer) || model.byteLength !== 32152673 ||
        !['auto','zh','en','ja','ko','fr','de','es','it','pt'].includes(language)) throw Error('input')
    const compiled = await WebAssembly.compile(binary)
    const engine = await createEngine({
      instantiateWasm(imports, ready) {
        const instance = new WebAssembly.Instance(compiled, imports)
        ready(instance, compiled)
        return instance.exports
      },
      print() {}, printErr() {}
    })
    phase = 'model'
    self.postMessage({ type: 'model' })
    let init
    engine.FS.writeFile('/tiny.bin', new Uint8Array(model), { canOwn: true })
    try {
      init = await engine.__wasm_init_whisper('/tiny.bin', false, false, '', -1)
    } finally { engine.FS.unlink('/tiny.bin') }
    if (!init?.ok) throw Error('model')
    let segments
    try {
      phase = 'speech'
      self.postMessage({ type: 'speech' })
      const result = await engine.__wasm_transcribe(init.id, samples, {
        language, translate: false, maxThreads: 1,
        onProgress(value) {
          if (Number.isFinite(value)) self.postMessage({ type: 'progress', value })
        }
      })
      if (!result?.ok || !Array.isArray(result.segments) || result.segments.length > 240) throw Error('speech')
      segments = result.segments.map(item => {
        if (typeof item.text !== 'string' || item.text.length > 4096) throw Error('text')
        return {
          text: item.text, start: Number(item.t0), end: Number(item.t1),
          noSpeechProb: item.noSpeechProb, avgLogprob: item.avgLogprob
        }
      })
    } finally { await engine.__wasm_free_whisper(init.id) }
    self.postMessage({ type: 'result', segments })
  } catch {
    self.postMessage({ type: 'error', phase })
  }
}
`
