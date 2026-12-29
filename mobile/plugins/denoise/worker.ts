// Static worker code imports the verified Jitsi ESM via a local Blob URL. Job
// parameters and decoded PCM are sent separately by structured clone.
export const workerCode = `
let engine
const frame = 480
// The bundled RNNoise 0.2 model adds a two-frame delay. Flush the tail before
// trimming it to the exact input length, then mix dry and wet samples in sync.
const delay = 2 * frame
function filter(pcm, strength) {
  if (!(pcm instanceof Float32Array) || !pcm.length || pcm.length > 48000 * 60 + 480 ||
      ![.5, .8, 1].includes(strength)) throw Error('input')
  const state = engine._rnnoise_create(0)
  if (!state) throw Error('state')
  let address = 0
  try {
    address = engine._malloc(frame * 4)
    if (!address) throw Error('malloc')
    const begin = address >>> 2
    const count = Math.ceil(pcm.length / frame) + delay / frame
    let limited = 0
    for (let n = 0; n < count; n++) {
      const offset = n * frame
      const input = engine.HEAPF32.subarray(begin, begin + frame)
      for (let i = 0; i < frame; i++) {
        const value = offset + i < pcm.length ? pcm[offset + i] : 0
        if (!Number.isFinite(value)) throw Error('pcm')
        input[i] = Math.max(-32768, Math.min(32767, value * 32768))
      }
      engine._rnnoise_process_frame(state, address, address)
      if (offset < delay) continue
      const pos = offset - delay
      const output = engine.HEAPF32
      for (let i = 0; i < frame && pos + i < pcm.length; i++) {
        const value = output[begin + i] / 32768 * strength + pcm[pos + i] * (1 - strength)
        if (!Number.isFinite(value)) throw Error('pcm')
        if (Math.abs(value) > 1) limited++
        pcm[pos + i] = Math.max(-1, Math.min(1, value))
      }
      if ((n + 1) % 50 === 0) self.postMessage({ type: 'progress', fraction: (n + 1) / count })
    }
    return limited
  } finally {
    if (address) engine._free(address)
    engine._rnnoise_destroy(state)
  }
}
self.onmessage = ({ data }) => {
  try {
    if (data.type === 'init') {
      engine = createEngine()
      if (!engine?.HEAPF32 || typeof engine._rnnoise_process_frame !== 'function') throw Error('engine')
      self.postMessage({ type: 'ready' })
    } else {
      const limited = filter(data.samples, data.strength)
      self.postMessage({ type: 'result', samples: data.samples, limited }, [data.samples.buffer])
    }
  } catch {
    self.postMessage({ type: 'error', init: data.type === 'init' })
  }
}
`
