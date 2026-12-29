// Shared by the browser-facing protocol and the real APK entry tests.
import assert from 'node:assert/strict'
import { readFile, mkdir, mkdtemp } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

export const root = fileURLToPath(new URL('../../', import.meta.url))
export const cache = join(root, '.cache/android')
await mkdir(cache, {recursive: true})
const edge = [
  process.env.SUPER_SLIME_TEST_BROWSER,
  join(process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe'),
  join(process.env.ProgramFiles || 'C:/Program Files', 'Microsoft/Edge/Application/msedge.exe'),
  join(process.env.ProgramFiles || 'C:/Program Files', 'Google/Chrome/Application/chrome.exe')
].find(path => path && existsSync(path))
assert(edge, '未找到可用的 Chromium 浏览器，请指定 SUPER_SLIME_TEST_BROWSER')
export const events = JSON.parse(await readFile(join(cache, 'bridge-events.json'), 'utf8'))
export const origin = 'https://appassets.androidplatform.net/'
export const newProfile = () => mkdtemp(join(cache, 'chromium-'))
export const launch = profile => chromium.launchPersistentContext(profile, {
  executablePath: edge, headless: true, viewport: {width: 390, height: 844}, deviceScaleFactor: 2,
  hasTouch: true, isMobile: true, locale: 'zh-CN', serviceWorkers: 'block',
  args: ['--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-sync', '--disable-component-update'],
  env: {...process.env, TMP: cache, TEMP: cache}
})
export const reply = (route, body) => route.fulfill({
  status: 200, contentType: 'application/octet-stream',
  headers: {'Access-Control-Allow-Origin': origin.slice(0, -1), 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox",
    'Content-Disposition': 'attachment'},
  body
})
