// Loaded as a module Worker. Only the verified ORT Blob URL is part of its
// source. User pixels, settings and model bytes arrive by structured clone.
export const workerCode = `
const side = 320, count = side * side
const mean = [.485, .456, .406], deviation = [.229, .224, .225]
let session

async function init(wasm, model) {
  ort.env.wasm.numThreads = 1
  ort.env.wasm.proxy = false
  ort.env.wasm.wasmBinary = wasm
  session = await ort.InferenceSession.create(new Uint8Array(model), {
    executionProviders: ['wasm'], executionMode: 'sequential',
    graphOptimizationLevel: 'disabled', enableCpuMemArena: false, enableMemPattern: false,
  })
  if (session.inputNames.length !== 1 || !session.outputNames.length) throw Error('model')
}

async function predict(rgba, clear) {
  if (!(rgba instanceof Uint8ClampedArray) || rgba.length !== count * 4) throw Error('size')
  const channels = new Float32Array(count * 3)
  for (let k = 0; k < 3; ++k) {
    for (let i = 0; i < count; ++i) {
      channels[k * count + i] = (rgba[4 * i + k] / 255 - mean[k]) / deviation[k]
    }
  }
  const tensor = new ort.Tensor('float32', channels, [1, 3, side, side])
  let prediction
  try {
    const key = session.outputNames[0]
    const result = await session.run({ [session.inputNames[0]]: tensor }, [key])
    prediction = result[key]
    const raw = prediction.data
    if (!(raw instanceof Float32Array) || raw.length !== count) throw Error('output')
    let low = Infinity, high = -Infinity
    for (const v of raw) {
      if (!Number.isFinite(v)) throw Error('output')
      low = Math.min(low, v)
      high = Math.max(high, v)
    }
    if (high - low < .01) throw Error('subject')
    const mask = new Uint8ClampedArray(count)
    for (let i = 0; i < count; ++i) {
      const a = (raw[i] - low) / (high - low)
      mask[i] = 255 * (clear ? 1.6 * a - .3 : a)
    }
    return mask
  } finally {
    prediction?.dispose()
    tensor.dispose()
  }
}

self.onmessage = async ({ data }) => {
  try {
    if (data.kind === 'init') {
      await init(data.wasm, data.model)
      self.postMessage({ kind: 'ready' })
    } else if (data.kind === 'run') {
      const mask = await predict(data.rgba, data.clear)
      self.postMessage({ kind: 'result', mask }, [mask.buffer])
    } else if (data.kind === 'release') {
      await session.release()
      session = undefined
      self.postMessage({ kind: 'released' })
    } else throw Error('message')
  } catch (error) {
    const message = String(error?.message ?? '')
    const code = message === 'subject' ? 'subject'
      : /out of memory|allocat|memory access|unable to grow/i.test(message) ? 'memory'
      : data.kind === 'init' ? 'init' : 'inference'
    self.postMessage({ kind: 'error', code })
  }
}
`
