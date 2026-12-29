'use strict'

const API = 'http://127.0.0.1:27183'
const CONTEXTS = ['image', 'video', 'link', 'page', 'frame', 'editable', 'selection', 'audio']
const ROOT = 'moodboard'

async function api (method, route, params = {}, body) {
  let res
  try {
    res = await fetch(`${API}${route}?${new URLSearchParams(params)}`, { method, body, headers: { 'X-Moodboard': '1' } })
  } catch {
    throw new Error('Obsidian n’est pas ouvert.')
  }
  const data = await res.json()
  if (!res.ok) throw new Error(data.error)
  return data
}

function notify (message) {
  return chrome.notifications.create({ type: 'basic', iconUrl: 'icon-128.png', title: 'Moodboard Obsidian', message })
}

/* ---------- Menu ---------- */

function createItem (item) {
  return new Promise((resolve, reject) => {
    chrome.contextMenus.create({ contexts: CONTEXTS, ...item }, () => {
      const e = chrome.runtime.lastError
      if (e) reject(new Error(e.message))
      else resolve()
    })
  })
}

async function updateMenu () {
  const boards = await api('GET', '/boards').then(r => r.boards, () => null)
  // Chrome arrête ce script au repos mais garde le menu : l'état est donc
  // conservé à part, pour ne reconstruire le menu que s'il a changé.
  const state = JSON.stringify(boards)
  const { menu } = await chrome.storage.session.get('menu')
  if (state === menu) return
  await chrome.storage.session.remove('menu')
  await chrome.contextMenus.removeAll()
  await createItem({ id: ROOT, title: 'Envoyer vers un moodboard' })
  const child = (id, title, extra) => createItem({ id, title, parentId: ROOT, ...extra })
  if (!boards) {
    await child('open', 'Obsidian est fermé : cliquer pour l’ouvrir')
  } else {
    // « & » marque un raccourci clavier dans un menu : on le double pour l'afficher.
    for (const b of boards) await child('board:' + b.path, b.name.replace(/&/g, '&&'))
    if (boards.length) await child('sep', undefined, { type: 'separator' })
    await child('new', '➕ Nouveau moodboard…')
  }
  await chrome.storage.session.set({ menu: state })
}

// Une seule reconstruction à la fois.
let queue = Promise.resolve()
function refreshMenu () {
  queue = queue.then(updateMenu).catch(e => console.error(e))
  return queue
}

// Chrome ne prévient pas à l'ouverture du menu : on l'actualise dès l'appui sur
// le bouton droit (content.js), et à chaque changement d'onglet ou de fenêtre.
chrome.runtime.onMessage.addListener(msg => { if (msg.type === 'refresh') refreshMenu() })
chrome.tabs.onActivated.addListener(refreshMenu)
chrome.windows.onFocusChanged.addListener(refreshMenu)
chrome.runtime.onStartup.addListener(refreshMenu)
chrome.runtime.onInstalled.addListener(refreshMenu)

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  // Chrome arrête un script inactif après 30 s : on le maintient pendant l'envoi.
  const alive = setInterval(() => chrome.runtime.getPlatformInfo(), 20000)
  try {
    await handleClick(info, tab)
  } catch (e) {
    console.error(e)
    await notify(e.message)
  } finally {
    clearInterval(alive)
    refreshMenu()
  }
})

/* ---------- Envoi ---------- */

async function handleClick (info, tab) {
  const ask = async (msg, frameId) => {
    const res = await chrome.tabs.sendMessage(tab.id, msg, { frameId })
    if (res?.error) throw new Error(res.error)
    return res?.value
  }
  const inPage = msg => ask(msg, info.frameId || 0)

  if (info.menuItemId === 'open') return chrome.tabs.update(tab.id, { url: 'obsidian://open' })

  const media = await findMedia(info, tab, inPage)
  if (!media) return notify('Aucune image ni vidéo trouvée à cet endroit. Si la page était déjà ouverte avant l’installation, recharge-la.')

  let board
  if (info.menuItemId === 'new') {
    let name
    try {
      // Toujours dans la page principale : Chrome bloque les questions des cadres intégrés.
      name = await ask({ type: 'ask-name' }, 0)
    } catch {
      throw new Error('Impossible de demander un nom sur cette page. Recharge-la, ou crée le moodboard dans Obsidian.')
    }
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
  // Pages où le script ne tourne pas : Chrome donne parfois l'adresse lui-même.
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
      const blob = await downloadInPage(url, inPage)
      if (isMedia(blob)) return blob
    } catch (e) { console.debug('Téléchargement depuis la page impossible', e) }
  }
  return null
}

// Chrome ne transmet que du texte entre la page et l'extension : le fichier
// passe donc par morceaux encodés en base64.
async function downloadInPage (url, inPage) {
  const { id, size, type } = await inPage({ type: 'fetch', url })
  const parts = []
  try {
    for (let start = 0; start < size;) {
      const { data, end } = await inPage({ type: 'chunk', id, start })
      parts.push(await (await fetch('data:application/octet-stream;base64,' + data)).blob())
      start = end
    }
  } finally {
    inPage({ type: 'release', id }).catch(() => {})
  }
  return new Blob(parts, { type })
}
