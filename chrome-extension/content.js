'use strict'

// Retient l'endroit du dernier clic droit, puis cherche le média qui s'y trouve,
// même caché sous un calque transparent (Instagram, Pinterest…).
let last = null

window.addEventListener('contextmenu', e => {
  last = { target: e.composedPath()[0], x: e.clientX, y: e.clientY }
}, true)

// Prévient l'extension dès l'appui, pour que la liste des moodboards soit à jour
// quand le menu s'affiche. Sans effet si l'extension vient d'être mise à jour.
window.addEventListener('mousedown', e => {
  if (e.button === 2 && chrome.runtime?.id) chrome.runtime.sendMessage({ type: 'refresh' }).catch(() => {})
}, true)

function stackAt (x, y, root = document) {
  const found = []
  for (const el of root.elementsFromPoint(x, y)) {
    const shadow = el instanceof HTMLElement ? chrome.dom.openOrClosedShadowRoot(el) : null
    if (shadow && shadow !== root) found.push(...stackAt(x, y, shadow))
    found.push(el)
  }
  return found
}

const absolute = u => { try { return new URL(u, document.baseURI).href } catch { return null } }

function fromSrcset (srcset) {
  return [...(srcset || '').matchAll(/(\S*[^,\s])(?:\s+([\d.]+)[wx])?\s*(?:,|$)/g)]
    .map(m => ({ url: absolute(m[1]), size: Number(m[2] || 1) }))
    .filter(c => c.url)
    .sort((a, b) => b.size - a.size)
    .map(c => c.url)
}

// Version pleine taille connue de quelques sites ; l'adresse d'origine reste en secours.
function upgrades (url) {
  if (/^https:\/\/i\.pinimg\.com\/\d+x(\d+)?(_RS)?\//.test(url)) {
    return [url.replace(/pinimg\.com\/[^/]+\//, 'pinimg.com/originals/'), url.replace(/pinimg\.com\/[^/]+\//, 'pinimg.com/736x/')]
  }
  if (/^https:\/\/pbs\.twimg\.com\/media\//.test(url)) {
    const u = new URL(url)
    u.searchParams.set('name', 'orig')
    return [u.href]
  }
  return []
}

function imageOf (img) {
  const current = img.currentSrc || img.src
  if (!current) return null
  const sets = [img.srcset]
  if (img.parentElement?.localName === 'picture') {
    // Seule la source réellement affichée : les autres peuvent être recadrées.
    for (const s of img.parentElement.querySelectorAll('source')) {
      if (fromSrcset(s.srcset).includes(current)) sets.unshift(s.srcset)
    }
  }
  const largest = sets.map(fromSrcset).find(list => list.includes(current))?.[0]
  const urls = [...upgrades(current), largest, current].filter(Boolean)
  return { kind: 'image', urls: [...new Set(urls)] }
}

// Adresse d'une publication précise, avec ou sans le pseudo devant (/p/ABC, /pseudo/p/ABC).
const POST = /^https?:\/\/[^/]+(?=\/)[^?#]*(\/status\/\d+|\/(p|reel|reels|tv)\/[\w-]+|\/stories\/[^/]+\/\d+|\/video\/\d+|\/comments\/\w+)/

// Sur un fil d'actualité, l'adresse utile est celle de la publication, pas de la page.
function postUrl (el) {
  if (POST.test(location.href)) return location.href
  for (let node = el, i = 0; node && i < 40; node = node.parentElement, i++) {
    const link = [...node.querySelectorAll('a[href]')].find(a => POST.test(a.href))
    if (link) return link.href
    if (node.localName === 'article') break
  }
  // Une page d'accueil ne désigne aucune vidéo : l'envoyer ne servirait à rien.
  const feed = location.pathname === '/' || location.hostname === 'www.instagram.com'
  return feed ? null : location.href
}

/* ---------- Instagram ---------- */

// Le code d'une publication est son numéro écrit en base 64.
// Les comptes privés ajoutent une clé après les 11 premiers caractères.
function instagramId (url) {
  const { pathname } = new URL(url)
  const story = pathname.match(/^\/stories\/[^/]+\/(\d+)/)
  if (story) return story[1]
  const code = pathname.match(/\/(?:p|reel|reels|tv)\/([\w-]+)/)?.[1]
  if (!code) return null
  const digits = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
  return [...code.slice(0, 11)].reduce((n, c) => n * 64n + BigInt(digits.indexOf(c)), 0n).toString()
}

// Dans un carrousel, la durée permet de retrouver la vidéo affichée.
function instagramVideos (item, duration) {
  const gap = v => Math.abs((v.video_duration || 0) - (duration || 0))
  const video = [item, ...(item.carousel_media || [])]
    .filter(v => v.video_versions?.length)
    .sort((a, b) => gap(a) - gap(b))[0]
  if (!video) return []
  return [...new Set([...video.video_versions].sort((a, b) => b.width - a.width).map(v => v.url))]
}

// Demande la vidéo à Instagram depuis la page, donc avec la session déjà ouverte.
async function askInstagram ({ url, duration }) {
  const id = location.hostname === 'www.instagram.com' && instagramId(url)
  if (!id) return []
  const res = await fetch(`https://www.instagram.com/api/v1/media/${id}/info/`, {
    credentials: 'include',
    headers: { 'X-IG-App-ID': '936619743392459' }
  })
  if (!res.ok) throw new Error('HTTP ' + res.status)
  const item = (await res.json()).items?.[0]
  return item ? instagramVideos(item, duration) : []
}

function videoOf (video) {
  const urls = [video.currentSrc, video.src, ...[...video.querySelectorAll('source')].map(s => s.src)].filter(Boolean)
  const direct = [...new Set(urls)].filter(u => /^(https?|data):/.test(u) && !/\.(m3u8|mpd)(\?|$)/.test(u))
  return { kind: 'video', urls: direct, page: postUrl(video), duration: video.duration }
}

function backgroundOf (el) {
  const m = getComputedStyle(el).backgroundImage.match(/url\("((?:[^"\\]|\\.)*)"\)/)
  const url = m && absolute(m[1].replace(/\\(.)/g, '$1'))
  return url ? { kind: 'image', urls: [...upgrades(url), url] } : null
}

function svgImageOf (el) {
  const url = absolute(el.href?.baseVal)
  return url ? { kind: 'image', urls: [url] } : null
}

function findMedia () {
  if (!last) return null
  const { target, x, y } = last
  const stack = [...new Set([target, ...stackAt(x, y)])].filter(el => el instanceof Element)
  const pick = (test, read) => {
    for (const el of stack) {
      const media = test(el) ? read(el) : null
      if (media) return media
    }
    return null
  }
  return pick(el => el === target && el.localName === 'img', imageOf) ||
    pick(el => el.localName === 'video', videoOf) ||
    pick(el => el.localName === 'img', imageOf) ||
    pick(el => el.localName === 'image', svgImageOf) ||
    pick(el => el !== document.body && el !== document.documentElement, backgroundOf)
}

const CHUNK = 6 * 1024 * 1024
const held = new Map()

function toBase64 (blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

async function answer (msg) {
  if (msg.type === 'find') {
    const media = findMedia()
    return media && { ...media, title: document.title }
  }
  if (msg.type === 'instagram') return askInstagram(msg)
  if (msg.type === 'fetch') {
    // Second essai, avec l'identité de la page : certains sites refusent le premier.
    const res = await fetch(msg.url, { credentials: msg.url.startsWith('blob:') ? 'same-origin' : 'include' })
    if (!res.ok) throw new Error('HTTP ' + res.status)
    const blob = await res.blob()
    const id = crypto.getRandomValues(new Uint32Array(2)).join('-')
    held.set(id, blob)
    return { id, size: blob.size, type: blob.type }
  }
  if (msg.type === 'chunk') {
    const blob = held.get(msg.id)
    const end = Math.min(msg.start + CHUNK, blob.size)
    return { data: await toBase64(blob.slice(msg.start, end)), end }
  }
  if (msg.type === 'release') held.delete(msg.id)
  if (msg.type === 'ask-name') return window.prompt('Nom du nouveau moodboard :')
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  answer(msg).then(value => reply({ value }), e => reply({ error: e.message }))
  return true // réponse différée
})
