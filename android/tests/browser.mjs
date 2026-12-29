// Run after android\build.cmd. A fresh profile is used, without an emulator or device.
// This checks the WebView-facing protocol in Chromium. It does not simulate the Android picker UI.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { cache, events, origin, newProfile, launch, reply } from './chromium.mjs'

const packURL = 'https://cdn.jsdelivr.net/npm/test-fixture@1.0.0/offline.js'
const pack = 'window.testFixture="本地模块已就绪"'
const packHash = createHash('sha256').update(pack).digest('hex')
const script = [
  'window.transcript=[]',
  'for(const name of ["super-slime-paste","super-slime-save"])window.addEventListener(name,e=>transcript.push(e.detail))',
  'window.ready=true'
].join(';')
const scriptHash = createHash('sha256').update(script).digest('base64')
const fixture = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">' +
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; ' +
  'script-src \'sha256-' + scriptHash + '\' blob:; worker-src blob:; img-src data: blob:; font-src data:; ' +
  'connect-src https://cdn.jsdelivr.net"><input type="file" multiple><script>' + script + '</script>'
const profile = await newProfile()
let fetches = 0
const blocked = []
async function open(content, allowFetch) {
  const context = await launch(profile)
  await context.route('**/*', async route => {
    const request = route.request()
    if (request.url() === origin) {
      return route.fulfill({status: 200, contentType: 'text/html; charset=UTF-8', body: content})
    }
    if (allowFetch && request.url() === packURL && request.method() === 'GET') {
      fetches++
      assert(!request.headers().referer && !request.headers().cookie)
      return reply(route, pack)
    }
    blocked.push(request.url())
    await route.abort()
  })
  return context
}

async function exercise(first) {
  const ctx = await open(fixture, first)
  try {
    const page = ctx.pages()[0]
    await page.goto(origin)
    assert.equal(await page.evaluate(() => window.isSecureContext && window.ready), true)
    const response = await page.evaluate(async ({first, packHash, packURL}) => {
      const hash = async buffer => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buffer)),
        b => b.toString(16).padStart(2, '0')).join('')
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('android-boundaries', 1)
        req.onupgradeneeded = () => req.result.createObjectStore('modules')
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
      if (first) {
        const res = await fetch(packURL, {credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-store'})
        const source = await res.arrayBuffer()
        if (await hash(source) !== packHash) throw new Error('SHA-256 mismatch')
        await new Promise((resolve, reject) => {
          const tx = db.transaction('modules', 'readwrite')
          tx.oncomplete = resolve
          tx.onabort = () => reject(tx.error)
          tx.objectStore('modules').put(source, packHash)
        })
      }
      const cached = await new Promise((resolve, reject) => {
        const req = db.transaction('modules').objectStore('modules').get(packHash)
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
      db.close()
      if (!cached || await hash(cached) !== packHash) throw new Error('cache unavailable')
      const url = URL.createObjectURL(new Blob([cached], {type:'text/javascript'}))
      const loader = document.createElement('script')
      loader.src = url
      try {
        await new Promise((resolve, reject) => {
          loader.onload = resolve
          loader.onerror = reject
          document.head.append(loader)
        })
      } finally { loader.remove(); URL.revokeObjectURL(url) }
      const workerURL = URL.createObjectURL(new Blob(['onmessage=e=>postMessage(e.data.toUpperCase())'], {type:'text/javascript'}))
      const worker = new Worker(workerURL)
      const answer = await new Promise((resolve, reject) => {
        worker.onmessage = e => resolve(e.data)
        worker.onerror = reject
        worker.postMessage('中文 worker')
      })
      worker.terminate()
      URL.revokeObjectURL(workerURL)
      const image = new Image()
      image.src = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="19" height="20"></svg>')
      await image.decode()
      return [window.testFixture, answer, image.width]
    }, {first, packHash, packURL})
    assert.deepEqual(response, ['本地模块已就绪', '中文 WORKER', 19])
    await page.locator('input[type=file]').setInputFiles([
      {name: '中文 文档.txt', mimeType: 'text/plain', buffer: Buffer.from('内容 一')},
      {name: 'File 2.txt', mimeType: 'text/plain', buffer: Buffer.from('内容 二')}
    ])
    const files = await page.locator('input').evaluate(input =>
      Promise.all(Array.from(input.files, async file => [file.name, await file.text()])))
    assert.deepEqual(files, [['中文 文档.txt','内容 一'],['File 2.txt','内容 二']])
    await page.evaluate(events.paste)
    await page.evaluate(events.save)
    await page.evaluate(events.cancel)
    const transcript = await page.evaluate(() => window.transcript)
    assert.deepEqual(transcript, [
      {ok:true,text:events.text,error:''}, {ok:true,name:'保存 副本.pdf',error:''}, {ok:false,name:'取消.pdf',error:'已取消'}
    ])
    assert.equal(await page.evaluate(events.back), false)
    assert.equal(await page.evaluate(events.ready), false)
    await page.evaluate(() => { window.superSlimeBack = () => true })
    assert.equal(await page.evaluate(events.back), true)
    assert.equal(await page.evaluate(events.ready), true)
    await page.evaluate(() => { window.superSlimeBack = () => false })
    assert.equal(await page.evaluate(events.back), false)
    await page.evaluate(() => { window.superSlimeBack = () => { throw new Error('test') } })
    assert.equal(await page.evaluate(events.back), false)
  } finally { await ctx.close() }
}

await exercise(true)
await exercise(false)
assert.equal(fetches, 1)
assert.deepEqual(blocked, [])
const result = {checks: ['secure origin', 'SHA-256', 'blob script', 'blob worker', 'data image', 'IndexedDB restart',
  'Chinese filenames and spaces', 'multiple files', 'Java callbacks', 'system back'], simulatedFetches:fetches, externalRequests:0}
await writeFile(join(cache, 'browser-test.json'), JSON.stringify(result, null, 2))
console.log('Chromium boundary checks passed after profile restart. No external service or Android device used.')
