// Bundles shell JS, hashes assets into Vite-compatible assets/<name>-<8>.<ext> with .vite/manifest.json
// (enabling T3 Server immutable caching), inlines early.js, and unblocks first paint: node tools/stamp.mjs <folder>
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pruneT3Css } from './prune-css.mjs'

const root = join(import.meta.dirname, '..')
const dir = process.argv[2]
const page = join(dir, 'index.html')
const assetsDir = join(dir, 'assets')
const viteDir = join(dir, '.vite')
const hash8 = buf => createHash('sha256').update(buf).digest('hex').slice(0, 8)
const move = (from, to) => { if (existsSync(from)) renameSync(from, to) }
const hasBun = spawnSync('bun', ['--version'], { stdio: 'ignore' }).status === 0

mkdirSync(assetsDir, { recursive: true })
mkdirSync(viteDir, { recursive: true })

// 1. Primary WASM, split rest WASM, and ride WASM -> assets/
const wasmPath = join(dir, 'blood-code.wasm')
const wasmHash = hash8(readFileSync(wasmPath))
const wasmName = `blood-code-${wasmHash}.wasm`
move(wasmPath, join(assetsDir, wasmName))
for (const ext of ['.br', '.gz']) move(wasmPath + ext, join(assetsDir, wasmName + ext))
for (const f of readdirSync(dir)) {
  if (/^blood-code\.rest-.*\.wasm(?:\.(?:br|gz))?$/.test(f) || /^ride\.wasm(?:\.(?:br|gz))?$/.test(f)) {
    move(join(dir, f), join(assetsDir, f))
  }
}

// 2. Prune unused @layer utilities from t3.css -> assets/t3-<8>.css + combined assets/blood-<8>.css
const t3Orig = readFileSync(join(dir, 't3.css'), 'utf8')
const { css: t3Pruned, stats: cssStats } = pruneT3Css(t3Orig, root)
const t3Raw = Buffer.from(t3Pruned, 'utf8')
const t3CssName = `t3-${hash8(t3Raw)}.css`
writeFileSync(join(assetsDir, t3CssName), t3Raw)
rmSync(join(dir, 't3.css'))
console.log(`pruned t3.css: ${(t3Orig.length / 1024).toFixed(0)} KB -> ${(t3Raw.length / 1024).toFixed(0)} KB (-${cssStats.dropped}/${cssStats.total} utility rules)`)

const BLOOD_CSS = ['blood-icons.css', 'mark.css', 'composer-flow.css', 'blood-reveal.css', 'conversation.css', 'settings-page.css', 'status-pill.css']
const bloodCssBuf = Buffer.concat(BLOOD_CSS.map(f => {
  const p = join(dir, f)
  const b = readFileSync(p)
  rmSync(p)
  return Buffer.concat([b, Buffer.from('\n')])
}))
const bloodCssName = `blood-${hash8(bloodCssBuf)}.css`
writeFileSync(join(assetsDir, bloodCssName), bloodCssBuf)

// 3. Inline early.js & standalone defer boot_ghost-<8>.js
const minifyClassic = file => {
  if (!hasBun) return readFileSync(file, 'utf8').replace(/^\s*\/\/.*$/gm, '').trim()
  return execFileSync('bun', ['build', file, '--target=browser', '--format=iife', '--minify'], { encoding: 'utf8', maxBuffer: 1 << 24 }).trim()
}
const earlyCode = minifyClassic(join(dir, 'early.js'))
rmSync(join(dir, 'early.js'))

const ghostCode = minifyClassic(join(dir, 'boot_ghost.js'))
const ghostName = `boot_ghost-${hash8(ghostCode)}.js`
writeFileSync(join(assetsDir, ghostName), ghostCode)
rmSync(join(dir, 'boot_ghost.js'))

// 4. Bundle ES modules into hashed chunks in assets/ (or fall back to importmap if bun is unavailable)
const KEEP_JS = new Set([
  'heic.js', 'panel_pdfjs.js', 'panel_pdfjs_worker.js', 'panel_sql.js', 'panel_pics.js',
  'mic_worklet.js', 'device_stream.js', 'diagram.js', 'diagram_math.js',
  'ride_show.js', 'ride_glsl.js', 'ride_step.js',
])
const EXTERNAL_JS = ['heic.js', 'panel_pdfjs.js', 'device_stream.js', 'diagram.js', 'diagram_math.js']

let mainName = '', coreName = '', importMapTag = ''
if (hasBun) {
  execFileSync('bun', [
    'build',
    join(dir, 'main.js'),
    join(dir, 'core.js'),
    '--splitting',
    '--format=esm',
    '--target=browser',
    '--minify',
    `--outdir=${assetsDir}`,
    '--entry-naming=[name]-[hash].[ext]',
    '--chunk-naming=chunk-[name]-[hash].[ext]',
    ...EXTERNAL_JS.map(f => `--external:./${f}`),
  ], { stdio: 'inherit' })
  const built = readdirSync(assetsDir)
  mainName = built.find(f => /^main-[\w-]{8}\.js$/.test(f)) ?? ''
  coreName = built.find(f => /^core-[\w-]{8}\.js$/.test(f)) ?? ''
  if (!mainName || !coreName) throw Error(`bun build did not produce hashed main/core chunks: main=${mainName} core=${coreName}`)
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.js')) continue
    if (KEEP_JS.has(f)) move(join(dir, f), join(assetsDir, f))
    else rmSync(join(dir, f))
  }
} else {
  const jsFiles = readdirSync(dir).filter(f => f.endsWith('.js')).sort()
  const h = createHash('sha256')
  for (const f of jsFiles) { h.update(f + '\0'); h.update(readFileSync(join(dir, f))) }
  const v = h.digest('hex').slice(0, 8)
  for (const f of jsFiles) move(join(dir, f), join(assetsDir, f))
  mainName = `main.js?v=${v}`
  importMapTag = `\n<script type="importmap">${JSON.stringify({ imports: Object.fromEntries(jsFiles.map(f => [`/assets/${f}`, `/assets/${f}?v=${v}`])) })}</script>`
}

// 5. Move remaining runtime assets (icons, fonts, sounds, shaders, panel CSS/SVGs, sql wasm) into assets/
const KEEP_ROOT = new Set(['index.html', 'BLOOD-ICONS-LICENSES', 'assets', '.vite'])
for (const f of readdirSync(dir)) {
  if (KEEP_ROOT.has(f) || f.endsWith('.png')) continue
  const p = join(dir, f)
  if (statSync(p).isFile()) move(p, join(assetsDir, f))
}

// 6. Rewrite index.html: inline early.js, static WASM preload, non-blocking CSS, modulepreload, defer boot_ghost
let html = readFileSync(page, 'utf8')
if (html.includes('data-blood-css')) throw Error('This build has been stamped already.')
const cssTags = [t3CssName, bloodCssName]
  .map(f => `<link rel="preload" as="style" href="/assets/${f}"><link rel="stylesheet" href="/assets/${f}" media="print" onload="this.media='all'" data-blood-css>`)
  .join('')
const preloadTags = `<link rel="preload" as="fetch" crossorigin href="/assets/${wasmName}">${cssTags}<link rel="modulepreload" href="/assets/${mainName}">${coreName ? `<link rel="modulepreload" href="/assets/${coreName}">` : ''}`
const headLine = '<script src="./early.js"></script><link rel="stylesheet" href="./t3.css"><link rel="stylesheet" href="./blood-icons.css"><link rel="stylesheet" href="./mark.css"><link rel="stylesheet" href="./composer-flow.css"><link rel="stylesheet" href="./blood-reveal.css"><link rel="stylesheet" href="./conversation.css"><link rel="stylesheet" href="./settings-page.css"><link rel="stylesheet" href="./status-pill.css"><link rel="modulepreload" href="./main.js"><link rel="modulepreload" href="./shell.js"><link rel="modulepreload" href="./link.js"><link rel="modulepreload" href="./comp_pen.js">'
if (!html.includes(headLine)) throw Error('index.html head tags do not match expected shell/index.html.')
html = html
  .replace('</title>', () => `</title>${importMapTag}`)
  .replace(headLine, () => `<script>${earlyCode}</script>${preloadTags}`)
  .replace('<script src="./boot_ghost.js"></script><script type="module" src="./main.js"></script>', () => `<script defer src="/assets/${ghostName}"></script><script type="module" src="/assets/${mainName}"></script>`)
writeFileSync(page, html)

// 7. Write Vite-compatible .vite/manifest.json for T3 server's immutable Cache-Control rule
const immutableRe = /^.+-[\w-]{8}\.(?:js|css|wasm)$/
const hashedAssets = readdirSync(assetsDir)
  .filter(f => immutableRe.test(f))
  .sort()
const manifestCss = [`assets/${t3CssName}`, `assets/${bloodCssName}`]
const mainEntry = `assets/${mainName.split('?')[0]}`
const manifestAssets = hashedAssets
  .map(f => `assets/${f}`)
  .filter(p => p !== mainEntry && !manifestCss.includes(p))
writeFileSync(join(viteDir, 'manifest.json'), JSON.stringify({
  'index.html': {
    file: mainEntry,
    css: manifestCss,
    assets: manifestAssets,
  },
}, null, 2) + '\n')

console.log(`stamped ${wasmHash} (${hashedAssets.length} immutable assets, bun=${hasBun})`)
