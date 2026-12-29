'use strict'

const API = 'http://127.0.0.1:27183'
const CONTEXTS = ['image', 'video', 'link', 'page', 'frame', 'editable', 'selection', 'audio']
const ROOT = 'moodboard'

async function api (method, route, params = {}, body) {
  let res
  try {
    res = await fetch(`${API}${route}?${new URLSearchParams(params)}`, { method, body, headers: { 'X-Moodboard': '1' } })
  } catch {
    throw Object.assign(new Error('Obsidian n’est pas ouvert.'), { offline: true })
  }
  const data = await res.json()
  if (!res.ok) throw new Error(data.error)
  return data
}

function notify (message) {
  return browser.notifications.create({ type: 'basic', iconUrl: 'icon.svg', title: 'Moodboard Obsidian', message })
}

/* ---------- Menu ---------- */

let menuState = null

function buildMenu (boards) {
  const state = JSON.stringify(boards)
  if (state === menuState) return false
  menuState = state
  browser.menus.removeAll()
  const add = (id, title, extra) => browser.menus.create({ id, title, contexts: CONTEXTS, ...extra })
  add(ROOT, 'Envoyer vers un moodboard')
  const child = (id, title, extra) => add(id, title, { parentId: ROOT, ...extra })
  if (!boards) {
    child('open', 'Obsidian est fermé : cliquer pour l’ouvrir')
    return true
  }
  // « & » marque un raccourci clavier dans un menu : on le double pour l'afficher.
  boards.forEach(b => child('board:' + b.path, b.name.replace(/&/g, '&&')))
  if (boards.length) child('sep', undefined, { type: 'separator' })
  child('new', '➕ Nouveau moodboard…')
  return true
}

async function refreshMenu () {
  const boards = await api('GET', '/boards').then(r => r.boards, () => null)
  if (buildMenu(boards)) await browser.menus.refresh()
}

browser.menus.onShown.addListener(refreshMenu)
buildMenu(null)
refreshMenu()

browser.menus.onClicked.addListener((info, tab) => {
  handleClick(info, tab).catch(e => {
    console.error(e)
    notify(e.message)
  })
})

/* ---------- Envoi ---------- */

async function handleClick (info, tab) {
  const inPage = msg => browser.tabs.sendMessage(tab.id, msg, { frameId: info.frameId || 0 })

  if (info.menuItemId === 'open') return inPage({ type: 'open-obsidian' })

  const media = await findMedia(info, tab, inPage)
  if (!media) return notify('Aucune image ni vidéo trouvée à cet endroit.')

  let board
  if (info.menuItemId === 'new') {
    const name = await inPage({ type: 'ask-name' })
    if (!name || !name.trim()) return
    board = await api('POST', '/boards', { name })
  } else {
    const path = info.menuItemId.slice('board:'.length)
    board = { path, name: path.split('/').pop().replace(/\.canvas$/, '') }
  }
  const params = { board: board.path, title: media.title || '' }

  let blob = await download(media.urls, inPage)
  if (!blob && media.kind === 'video' && /^https:\/\/www\.instagram\.com\//.test(media.page || '')) {
    const urls = await inPage({ type: 'instagram', url: media.page, duration: media.duration })
      .catch(e => { console.debug('Instagram n’a pas donné la vidéo', e); return [] })
    blob = await download(urls, inPage)
  }
  if (blob) {
    await api('POST', '/media', params, blob)
    return notify(`Ajouté à « ${board.name} »`)
  }
  if (media.kind === 'video' && /^https?:/.test(media.page || '')) {
    // Vidéo diffusée en flux : c'est Obsidian qui la télécharge, via yt-dlp.
    await api('POST', '/stream', { ...params, url: media.page })
    return notify(`Vidéo en cours de téléchargement vers « ${board.name} »`)
  }
  if (media.kind === 'video' && !media.page) {
    throw new Error('Publication introuvable. Ouvre la vidéo sur sa propre page, puis refais le clic droit.')
  }
  throw new Error('Ce site empêche de récupérer ce média.')
}

async function findMedia (info, tab, inPage) {
  const found = await inPage({ type: 'find' }).catch(() => null)
  if (found) return found
  // Pages où le script ne tourne pas : Firefox donne parfois l'adresse lui-même.
  if (!info.srcUrl) return null
  return {
    kind: info.mediaType === 'video' ? 'video' : 'image',
    urls: /^(https?|data):/.test(info.srcUrl) ? [info.srcUrl] : [],
    page: info.frameUrl || info.pageUrl,
    title: tab.title
  }
}

const isMedia = blob => blob.size > 16 && !/^(text\/(html|plain)|application\/(json|xml|vnd\.apple\.mpegurl|dash\+xml|x-mpegurl))/i.test(blob.type)

async function download (urls, inPage) {
  for (const url of urls) {
    if (!url.startsWith('blob:')) {
      try {
        const res = await fetch(url, { credentials: 'include' })
        if (res.ok) {
          const blob = await res.blob()
          if (isMedia(blob)) return blob
        }
      } catch (e) { console.debug('Téléchargement direct impossible', e) }
    }
    try {
      const blob = await inPage({ type: 'fetch', url })
      if (blob && isMedia(blob)) return blob
    } catch (e) { console.debug('Téléchargement depuis la page impossible', e) }
  }
  return null
}
