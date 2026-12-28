// Ties T3 Code's editor (comp_pen.js) to the page lazily: keeps a lightweight plain-text contenteditable shim
// active on boot/read-only/plain-text typing, and dynamically loads the 674 KB ProseMirror/Tiptap bundle on demand
// the first time rich composer features (chips, markdown fences, @/$/# cues, paste/drop, undo, mode) are needed.
import { extra, hello, beyond, aside, cut } from './main.js'
const app = window.bloodCode, find = s => document.querySelector(s), MIME = 'web application/x-t3-context-fragment+json'
const RICH = /\]\(t3-|```|<span|[@/$#]|data-raw|data-slot=/i
let mode = 'rich', offer = { skills: [], models: [] }, turned = '', plain = 0, brought = '', linked = '', copied = '', inks = 0, fresh = 0, stillOn = false
let penMod = null
const waits = new Map(), drawnCache = new Map(), layer = () => !!app.place('layer')?.firstElementChild

export const page = {
  ask: raw => app.event('pen-ask', '', raw),
  ink: (lang, code, cb) => { const n = String(++inks); waits.set(n, cb); app.event('pen-ink', `${n} ${lang}`, code) },
  fresh: () => { if (fresh) return; fresh = 1; queueMicrotask(() => { fresh = 0; extra['chips-again']?.() }) },
  layer, sends: e => !e.shiftKey && !e.isComposing && !extra.holds?.(e),
  path: () => !!find('[data-r=layer] [data-fill=path]'),
  bare: () => Date.now() - plain < 1000,
  bring: f => { brought = ''; app.event('pen-bring', '', JSON.stringify(f)); return new Map(brought.split('\n').filter(Boolean).map(l => l.split(' '))) },
  links: text => { linked = text; app.event('pen-links', '', text); return linked },
  records: ids => { copied = ''; app.event('pen-records', '', ids.join('\n')); return copied },
}

const readPlain = el => {
  if (!el.firstElementChild) return (el.textContent ?? '').replace(/\r\n/g, '\n')
  const out = []
  const walk = n => {
    if (n.nodeType === 3) out.push(n.nodeValue)
    else if (n.nodeName === 'BR') out.push('\n')
    else if (n.nodeType === 1) {
      if (/^(DIV|P)$/.test(n.nodeName) && out.length && !out[out.length - 1].endsWith('\n')) out.push('\n')
      for (const c of n.childNodes) walk(c)
    }
  }
  walk(el)
  return out.join('').replace(/\r\n/g, '\n').replace(/\n$/, '')
}

const textOffset = (root, target, offset) => {
  if (!root.contains(target)) return readPlain(root).length
  if (target === root) {
    let n = 0
    for (let i = 0; i < Math.min(offset, root.childNodes.length); i++) n += readPlain(root.childNodes[i]).length
    return n
  }
  const r = document.createRange()
  r.selectNodeContents(root)
  r.setEnd(target, offset)
  return r.toString().length
}

const getRange = el => {
  const s = getSelection()
  if (!s || !s.rangeCount || !el.contains(s.anchorNode)) { const n = readPlain(el).length; return { start: n, end: n } }
  const r = s.getRangeAt(0)
  return { start: textOffset(el, r.startContainer, r.startOffset), end: textOffset(el, r.endContainer, r.endOffset) }
}

const setCaret = (el, a, b = a) => {
  const s = getSelection(); if (!s) return
  if (!el.firstChild) { el.textContent = ''; s.collapse(el, 0); return }
  const node = el.firstChild
  const max = node.nodeType === 3 ? node.nodeValue.length : 0
  const r = document.createRange()
  r.setStart(node, Math.max(0, Math.min(a, max)))
  r.setEnd(node, Math.max(0, Math.min(b, max)))
  s.removeAllRanges(); s.addRange(r)
}

const parseKnown = html => {
  if (!html) return ''
  if (!html.includes('<')) return html
  const t = document.createElement('template')
  t.innerHTML = html
  for (const h of t.content.querySelectorAll('[data-raw]')) drawnCache.set(h.dataset.raw, h.outerHTML)
  const walk = n => n.nodeType === 3 ? n.data : n.dataset?.raw ?? (n.localName === 'br' ? '\n' : [...n.childNodes].map(walk).join(''))
  return walk(t.content)
}

const upgrade = el => {
  if (!el || !el.isConnected || el.pen?.editor) return Promise.resolve(el?.pen)
  if (el._upgrading) return el._upgrading
  el._upgrading = (penMod ??= import('./comp_pen.js')).then(({ mount }) => {
    el._upgrading = null
    if (!el.isConnected || el.pen?.editor) return el.pen
    const cur = readPlain(el), on = document.activeElement === el, sel = on ? getRange(el) : null
    el.textContent = ''
    const p = el.pen = mount(el, page)
    p.offer(offer.skills, offer.models)
    p.mode(mode)
    if (stillOn) p.still(true)
    for (const [raw, html] of drawnCache) p.drawn(raw, html)
    if (turned) p.turn(turned, cur)
    else if (cur) p.set(cur)
    if (on) {
      if (sel && (sel.start !== cur.length || sel.end !== cur.length)) p.edit(sel.start, sel.end, cur.slice(sel.start, sel.end), sel.start, sel.end)
      else p.end()
    }
    return p
  }).catch(() => { el._upgrading = null; return el.pen })
  return el._upgrading
}

const makeShim = el => {
  const shim = {
    said: () => readPlain(el),
    set: v => {
      const next = String(v ?? '')
      el.textContent = next
      if (next && RICH.test(next)) upgrade(el)
    },
    range: () => getRange(el),
    edit: (start, end, rep = '', cStart, cEnd) => {
      const cur = readPlain(el), ins = String(rep ?? '')
      const a = Math.max(0, Math.min(start ?? 0, cur.length)), b = Math.max(a, Math.min(end ?? a, cur.length))
      const next = cur.slice(0, a) + ins + cur.slice(b)
      el.textContent = next
      if (document.activeElement === el) setCaret(el, cStart ?? (a + ins.length), cEnd ?? (cStart ?? (a + ins.length)))
      app.event('draft', '', next)
      if (next && RICH.test(next)) upgrade(el)
    },
    end: () => {
      el.focus({ preventScroll: true })
      const n = readPlain(el).length
      setCaret(el, n, n)
    },
    turn: (key, text) => {
      turned = key
      shim.set(text ?? '')
    },
    offer: (skills, models) => { offer = { skills, models } },
    mode: v => { mode = v; if (v && v !== 'rich') upgrade(el) },
    still: on => { stillOn = !!on; el.contentEditable = stillOn ? 'false' : 'true' },
    empty: () => readPlain(el) === '',
    edge: up => {
      const cur = readPlain(el)
      if (!cur) return true
      const { start, end } = getRange(el)
      if (start !== end) return false
      return !(up ? cur.slice(0, start) : cur.slice(start)).includes('\n')
    },
    before: () => readPlain(el).slice(0, getRange(el).end),
    spot: () => {
      let alive = true
      const saved = getRange(el)
      return { live: () => alive, get: () => saved, drop: () => { alive = false } }
    },
    known: html => {
      const out = parseKnown(html)
      if ((html && RICH.test(html)) || (out && RICH.test(out))) upgrade(el)
      return out
    },
    chipRange: () => null,
    mute: () => false,
    tell: () => app.event('draft', '', readPlain(el)),
    paste: t => {
      const rep = page.links(String(t ?? ''))
      const { start, end } = getRange(el)
      shim.edit(start, end, rep, start + rep.length, start + rep.length)
      upgrade(el)
    },
    drawn: (raw, html) => { drawnCache.set(raw, html); if (readPlain(el).includes(raw)) upgrade(el) },
    relabel: (old, next, label, html) => {
      if (html) drawnCache.set(next, html)
      if (readPlain(el).includes(old)) upgrade(el).then(p => p?.relabel(old, next, label, html))
      return false
    },
    cut: pred => { if (readPlain(el)) upgrade(el).then(p => p?.cut(pred)); return false },
    language: v => { upgrade(el).then(p => p?.language(v)) },
    tail: s => { upgrade(el).then(p => p?.tail(s)); return false },
    ready: () => upgrade(el),
    get editor() { return null },
  }
  return shim
}

/** The editor of the message box, or nothing where there is no box. */
export const pen = () => {
  const e = aside('[data-input=draft]'); if (!e) return; if (e.pen) return e.pen
  const had = e.innerHTML, on = document.activeElement === e
  const p = e.pen = makeShim(e)
  const text = parseKnown(had).replace(/\n$/, '')
  if (turned) p.turn(turned, text)
  else if (text) p.set(text)
  if (on) p.end()
  if ((had && RICH.test(had)) || mode !== 'rich') upgrade(e)
  return p
}

extra.pen = pen
Object.assign(extra, {
  'pen-is': v => { const [raw, html] = cut(v); pen()?.drawn(raw, html) },
  'pen-relabel': v => { try { const d = JSON.parse(v); pen()?.relabel(d.old, d.next, d.label, d.html) } catch { } },
  'pen-ink-is': v => { const [n, html] = cut(v), cb = waits.get(n); waits.delete(n); cb?.(html) },
  'pen-records-are': v => { copied = v }, 'pen-brought': v => { brought = v }, 'pen-links-are': v => { linked = v },
  'pen-offer': v => { offer = JSON.parse(v); pen()?.offer(offer.skills, offer.models) },
  'pen-mode': v => { mode = v; pen()?.mode(v) },
  'pen-lang': v => pen()?.language(v),
  // An answer to a question has the thread's own steps back wait for it.
  'pen-turn': v => { const [key, text] = cut(v); turned = key.includes('|') ? key.split('|')[0] + '\0answer' : key; pen()?.turn(turned, text) },
})

addEventListener('keydown', e => {
  if (e.shiftKey && (e.metaKey || e.ctrlKey) && !e.altKey && e.code === 'KeyV') plain = Date.now()
  const el = e.target
  if (el?.dataset?.input !== 'draft' || el.pen?.editor) return
  if ((e.key === 'Enter' && e.shiftKey) || ((e.metaKey || e.ctrlKey) && /^[zZbBiI]$/.test(e.key)) || /^[@/$#`[]$/.test(e.key)) upgrade(el)
}, true)

document.addEventListener('input', e => {
  const el = e.target
  if (el?.dataset?.input !== 'draft' || el.pen?.editor) return
  const t = readPlain(el)
  if (t && RICH.test(t)) upgrade(el)
}, true)

document.addEventListener('paste', e => {
  const el = e.target?.closest?.('[data-input=draft]')
  if (!el || el.pen?.editor) return
  const dt = e.clipboardData; if (!dt) return
  if (carries(dt) || dt.files?.length) { upgrade(el); return }
  const t = dt.getData('text/plain')
  if (!t) return
  e.preventDefault(); e.stopPropagation()
  el.pen?.paste(t)
}, true)

document.addEventListener('drop', e => {
  const el = e.target?.closest?.('[data-input=draft]')
  if (el && !el.pen?.editor) upgrade(el)
}, true)

/** True when what is pasted came from a message, with its records. */
export const carries = d => !!d.getData(MIME) || /data-t3-context-fragment=/.test(d.getData('text/html'))

new MutationObserver(l => {
  if (!beyond(l)) return
  const e = aside('[data-input=draft]')
  if (e && !e.pen) pen()
}).observe(document.getElementById('root'), { childList: true, subtree: true })

const here = () => app.event('pen-here'); hello.push(here); pen(); here()
