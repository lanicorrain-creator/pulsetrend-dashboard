import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const packageConfig = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)))

test('desktop app uses a separate bundled renderer and preserves its app identity', () => {
  const main = readFileSync(new URL('../electron/main.js', import.meta.url), 'utf8')
  const vite = readFileSync(new URL('../vite.config.js', import.meta.url), 'utf8')
  assert.ok(main.includes('../desktop-dist/index.html'))
  assert.ok(vite.includes("outDir: process.env.ELECTRON === 'true' ? 'desktop-dist' : 'dist'"))
  assert.ok(packageConfig.build.files.includes('desktop-dist/**/*'))
  assert.equal(packageConfig.build.appId, 'com.pulsetrend.dashboard')
  assert.equal(packageConfig.build.productName, 'PulseTrend')
  assert.equal(packageConfig.main, 'electron/main.js')
})

test('application package file list excludes workspace secrets and saved user data', () => {
  const allowed = packageConfig.build.files
  assert.deepEqual(allowed, ['desktop-dist/**/*', 'electron/**/*', 'public/**/*', 'package.json'])
  for (const secretPath of ['.nxcode-secrets', '.env', 'keys.json', 'Mac-Applications']) {
    assert.equal(allowed.some(pattern => pattern.startsWith(secretPath)), false)
  }
})

test('Mac launch helper requires consent and is scoped only to the adjacent app', () => {
  const helper = readFileSync(new URL('../electron/Prepare-PulseTrend.command', import.meta.url), 'utf8')
  assert.ok(helper.includes('app_path="$PWD/PulseTrend.app"'))
  assert.ok(helper.includes('if [ "$answer" != \'YES\' ]'))
  assert.ok(helper.includes('codesign --verify --deep --strict "$app_path"'))
  assert.equal(helper.includes('sudo'), false)
  assert.equal(helper.includes('spctl'), false)
  assert.equal(helper.includes('rm '), false)
})
