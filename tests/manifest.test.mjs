import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const readJson = (relative) => JSON.parse(fs.readFileSync(path.join(root, relative), 'utf8'))
const readText = (relative) => fs.readFileSync(path.join(root, relative), 'utf8')

test('manifest declares a local Host-only DSH bundle with required resources', () => {
  const manifest = readJson('package.json')
  assert.equal(manifest.name, '@local/dsh-char-sanitizer')
  assert.equal(manifest.type, 'module')
  assert.equal(manifest.exports['.'], './index.js')
  assert.equal(manifest.exports['./icon'], './icon.svg')
  assert.equal(manifest.exports['./locale/*.json'], './locale/*.json')
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(manifest.engines.dsh, '^0.3.0-rc.5')
  assert.equal(manifest.files.includes('index.js'), true)
  assert.equal(manifest.files.includes('src'), true)
  assert.equal(manifest.files.includes('locale/*.json'), true)
  assert.equal(manifest.files.includes('cordis.patch.yml'), true)
  assert.equal(manifest.files.includes('icon.svg'), true)
  assert.equal(manifest.files.includes('README.md'), true)
  for (const entry of manifest.files) {
    if (entry === 'src' || entry.includes('*')) continue
    assert.equal(fs.existsSync(path.join(root, entry)), true, `missing packaged file: ${entry}`)
  }
})

test('bundle patch inserts the package row with the expected name', () => {
  const patch = readText('cordis.patch.yml')
  assert.match(patch, /^\s*- insert:/m)
  assert.match(patch, /id:\s*dsh-char-sanitizer/)
  assert.match(patch, /name:\s*'@local\/dsh-char-sanitizer'/)
})

test('English and Chinese metadata describe the plugin and its session-log limitation', () => {
  for (const lang of ['en', 'zh']) {
    const metadata = readJson(`locale/${lang}.json`).meta
    assert.equal(typeof metadata.title, 'string')
    assert.equal(metadata.title.length > 0, true)
    assert.equal(typeof metadata.description, 'string')
    assert.equal(metadata.description.length > 0, true)
    assert.match(metadata.description, /U\+0000/)
    assert.match(metadata.description, /Session|会话/)
  }
})

test('icon is a self-contained 36px SVG with no text, scripts, or external assets', () => {
  const svgPath = path.join(root, 'icon.svg')
  const svg = readText('icon.svg')
  assert.equal(fs.statSync(svgPath).size <= 256 * 1024, true)
  assert.match(svg, /^<svg width="36" height="36" viewBox="0 0 36 36" fill="none" xmlns="http:\/\/www\.w3\.org\/2000\/svg">/)
  for (const forbidden of ['<script', '<style', '<image', '<foreignObject', '<text', 'onload=', 'href=', 'url(http']) {
    assert.equal(svg.includes(forbidden), false, `unexpected SVG content: ${forbidden}`)
  }
  assert.match(svg, /<path /)
  assert.match(svg, /<linearGradient id="char-sanitizer-funnel"/)
})
