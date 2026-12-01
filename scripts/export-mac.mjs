import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, chmodSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'

const root = process.cwd()
const output = path.join(root, 'Mac-Applications')
const preparedIndex = process.argv.indexOf('--prepared')
const prepared = preparedIndex >= 0 ? process.argv[preparedIndex + 1] : null
const temporary = mkdtempSync(path.join(tmpdir(), 'pulsetrend-mac-'))
const bundles = prepared ? path.resolve(prepared) : path.join(temporary, 'bundles')

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', ...options })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${command} failed; export was not completed.`)
}

try {
  for (const chip of ['Apple-Silicon', 'Intel']) {
    if (existsSync(path.join(output, `PulseTrend-${chip}.tar.gz`))) {
      throw new Error('Mac application archives already exist. Move the previous archives somewhere safe before creating another export.')
    }
  }

  if (!prepared) {
    run('npm', ['run', 'build:electron'])
    run(path.join(root, 'node_modules/.bin/electron-builder'), [
      '--mac', '--dir', '--x64', '--arm64', '--publish', 'never',
      '--config.npmRebuild=false', '--config.mac.identity=null',
      `--config.directories.output=${bundles}`,
    ], { env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' } })
  }

  mkdirSync(output, { recursive: true })
  for (const [chip, directory] of [['Apple-Silicon', 'mac-arm64'], ['Intel', 'mac']]) {
    const folder = `PulseTrend-${chip}`
    const stage = path.join(temporary, folder)
    mkdirSync(stage)
    cpSync(path.join(bundles, directory, 'PulseTrend.app'), path.join(stage, 'PulseTrend.app'), {
      recursive: true, dereference: false, verbatimSymlinks: true,
    })
    copyFileSync(path.join(root, 'electron/Prepare-PulseTrend.command'), path.join(stage, 'Prepare-PulseTrend.command'))
    chmodSync(path.join(stage, 'Prepare-PulseTrend.command'), 0o755)
    copyFileSync(path.join(root, 'electron/MAC-INSTRUCTIONS.txt'), path.join(stage, 'READ-ME.txt'))
    run('tar', ['-czf', path.join(output, `${folder}.tar.gz`), '-C', temporary, folder])
    console.log(`Prepared ${chip} Mac application archive.`)
  }
  copyFileSync(path.join(root, 'electron/MAC-INSTRUCTIONS.txt'), path.join(output, 'START-HERE.txt'))
  console.log('Use the preview panel Download button and follow the included Mac instructions.')
} finally {
  rmSync(temporary, { recursive: true, force: true })
}
