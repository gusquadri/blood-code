// Conservative build-time pruner for unused utility rules inside @layer utilities of t3.css.
// Keeps source shell/t3.css untouched so tools/has.mjs --check and upstream syncs remain clean.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

// Collect every class token & dynamic prefix referenced across src/ and shell/ (excluding tests & t3.css).
function collectUsed(root) {
  const tokens = new Set()
  const prefixes = new Set()
  const scanText = text => {
    // Extract candidate class tokens (anything made of Tailwind utility characters).
    for (const m of text.matchAll(/[A-Za-z0-9_!@/:.\[\]()%#,-]+/g)) {
      const tok = m[0]
      if (tok.length < 2 || tok.length > 140) continue
      tokens.add(tok)
    }
    // Extract dynamic interpolation prefixes like `bg-$tone`, `text-${c}`, `col-span-$n`, `scale-x-[$v]`
    for (const m of text.matchAll(/([A-Za-z@][A-Za-z0-9_:/\[\]-]*-)\$\{?/g)) {
      if (m[1].length >= 3) prefixes.add(m[1])
    }
  }
  for (const dir of ['src', 'shell']) {
    const base = join(root, dir)
    for (const f of readdirSync(base)) {
      if (f === 't3.css' || f.endsWith('_tests.blood')) continue
      if (!/\.(blood|js|html|css)$/.test(f)) continue
      const p = join(base, f)
      if (!statSync(p).isFile()) continue
      scanText(readFileSync(p, 'utf8'))
    }
  }
  return { tokens, prefixes }
}

// Unescape a CSS class selector identifier (e.g. `sm\:w-1\/2` -> `sm:w-1/2`, `\32 xl\:px-4` -> `2xl:px-4`).
function unescapeIdent(raw) {
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '\\' && i + 1 < raw.length) {
      if (/[0-9a-fA-F]/.test(raw[i + 1])) {
        let hex = '', j = i + 1
        while (j < raw.length && hex.length < 6 && /[0-9a-fA-F]/.test(raw[j])) { hex += raw[j++] }
        if (raw[j] === ' ') j++
        out += String.fromCodePoint(parseInt(hex, 16))
        i = j - 1
      } else {
        out += raw[++i]
      }
    } else {
      out += raw[i]
    }
  }
  return out
}

// Extract top-level `.class` tokens from a single CSS selector branch (skipping attribute values and pseudo args).
function extractClasses(sel) {
  const classes = []
  let i = 0, n = sel.length, quote = '', bracket = 0
  while (i < n) {
    const c = sel[i]
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; i++; continue }
    if (c === '"' || c === "'") { quote = c; i++; continue }
    if (c === '\\') { i += 2; continue }
    if (c === '[') { bracket++; i++; continue }
    if (c === ']') { if (bracket > 0) bracket--; i++; continue }
    if (bracket === 0 && c === '.') {
      let j = i + 1
      while (j < n) {
        const ch = sel[j]
        if (ch === '\\') { j += 2; continue }
        if (/[\s>+~,:.\[#()\{\}]/.test(ch)) break
        j++
      }
      if (j > i + 1) classes.push(unescapeIdent(sel.slice(i + 1, j)))
      i = j
      continue
    }
    i++
  }
  return classes
}

// Split a CSS block body into top-level statements (`rule` or `@at-rule { ... }`), respecting escapes/strings/comments.
function splitStatements(css, start, end) {
  const out = []
  let i = start, stmtStart = start, depth = 0, quote = ''
  while (i < end) {
    const c = css[i]
    if (quote) {
      if (c === '\\') i += 2
      else { if (c === quote) quote = ''; i++ }
      continue
    }
    if (c === '/' && css[i + 1] === '*') {
      const close = css.indexOf('*/', i + 2)
      i = close < 0 ? end : close + 2
      continue
    }
    if (c === '\\') { i += 2; continue }
    if (c === '"' || c === "'") { quote = c; i++; continue }
    if (c === '{') {
      depth++
      i++
      continue
    }
    if (c === '}') {
      depth--
      i++
      if (depth === 0) {
        out.push(css.slice(stmtStart, i))
        stmtStart = i
      }
      continue
    }
    if (c === ';' && depth === 0) {
      i++
      out.push(css.slice(stmtStart, i))
      stmtStart = i
      continue
    }
    i++
  }
  if (stmtStart < end) out.push(css.slice(stmtStart, end))
  return out
}

// Find the top-level `{` that opens a CSS rule or at-rule header.
function findOpenBrace(stmt) {
  let quote = ''
  for (let i = 0; i < stmt.length; i++) {
    const c = stmt[i]
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; continue }
    if (c === '\\') { i++; continue }
    if (c === '"' || c === "'") { quote = c; continue }
    if (c === '{') return i
  }
  return -1
}

// Split selector list on top-level commas (outside `(...)` and `[...]`).
function splitSelectors(head) {
  const out = []
  let start = 0, paren = 0, bracket = 0, quote = ''
  for (let i = 0; i < head.length; i++) {
    const c = head[i]
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; continue }
    if (c === '\\') { i++; continue }
    if (c === '"' || c === "'") { quote = c; continue }
    if (c === '(') paren++
    else if (c === ')') paren--
    else if (c === '[') bracket++
    else if (c === ']') bracket--
    else if (c === ',' && paren === 0 && bracket === 0) { out.push(head.slice(start, i)); start = i + 1 }
  }
  out.push(head.slice(start))
  return out
}

// Conservative keep check for a single unescaped utility class name.
function classUsed(cls, tokens, prefixes) {
  if (tokens.has(cls)) return true
  const col = cls.lastIndexOf(':')
  const base = col >= 0 ? cls.slice(col + 1) : cls
  // Always retain app/editor/component classes that may be synthesized dynamically at runtime.
  if (/^(?:ProseMirror|tiptap|composer-|chat-|blood-|bc-|t3-|lucide-|file-tree-|diffs-|hljs|language-|group|peer|not-|in-|has-)/.test(base)) return true
  for (const p of prefixes) {
    if (cls.startsWith(p) || (col < 0 && base.startsWith(p))) return true
  }
  return false
}

function pruneBlock(css, start, end, tokens, prefixes, stats) {
  const stmts = splitStatements(css, start, end)
  let out = ''
  for (const stmt of stmts) {
    const trimmed = stmt.trim()
    if (!trimmed) continue
    const open = findOpenBrace(stmt)
    if (open < 0) { out += stmt; continue }
    const head = stmt.slice(0, open).trim()
    if (head.startsWith('@media') || head.startsWith('@supports') || head.startsWith('@container') || head.startsWith('@starting-style')) {
      const inner = pruneBlock(stmt, open + 1, stmt.length - 1, tokens, prefixes, stats)
      if (inner.trim()) out += `${stmt.slice(0, open + 1)}${inner}}`
      continue
    }
    if (head.startsWith('@')) { out += stmt; continue }
    const branches = splitSelectors(head)
    let keep = false
    for (const branch of branches) {
      const classes = extractClasses(branch)
      // Keep rules with no class selector (element/attribute/root) or where every class in at least one branch is used.
      if (classes.length === 0 || classes.every(c => classUsed(c, tokens, prefixes))) { keep = true; break }
    }
    stats.total++
    if (keep) { out += stmt; stats.kept++ }
    else { stats.dropped++; stats.droppedBytes += stmt.length }
  }
  return out
}

export function pruneT3Css(cssText, root) {
  const marker = '@layer utilities{'
  const idx = cssText.indexOf(marker)
  if (idx < 0) return { css: cssText, stats: { total: 0, kept: 0, dropped: 0, droppedBytes: 0 } }
  // Find matching closing `}` of `@layer utilities{...}`
  let i = idx + marker.length, depth = 1, quote = ''
  while (i < cssText.length && depth > 0) {
    const c = cssText[i]
    if (quote) { if (c === '\\') i += 2; else { if (c === quote) quote = ''; i++ } continue }
    if (c === '/' && cssText[i + 1] === '*') { const close = cssText.indexOf('*/', i + 2); i = close < 0 ? cssText.length : close + 2; continue }
    if (c === '\\') { i += 2; continue }
    if (c === '"' || c === "'") { quote = c; i++; continue }
    if (c === '{') depth++
    else if (c === '}') depth--
    i++
  }
  if (depth !== 0) return { css: cssText, stats: { total: 0, kept: 0, dropped: 0, droppedBytes: 0 } }
  const { tokens, prefixes } = collectUsed(root)
  const stats = { total: 0, kept: 0, dropped: 0, droppedBytes: 0 }
  const inner = pruneBlock(cssText, idx + marker.length, i - 1, tokens, prefixes, stats)
  return { css: cssText.slice(0, idx + marker.length) + inner + cssText.slice(i - 1), stats }
}
