'use strict'

const { Plugin, Notice, Modal, Setting, TFile, MarkdownRenderer, FileSystemAdapter, normalizePath, getLanguage } = require('obsidian')
const http = require('http')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawn } = require('child_process')

const PORT = 27183
const ROOT = 'Moodboards'
const MEDIA = 'Médias'
const SHARES = ROOT + '/Partages'
const EXPORTS = ROOT + '/Exports'
const MAX_BODY = 1024 * 1024 * 1024
const SHARE_LIMIT = 4.8 * 1024 * 1024 // Share Note refuse les fichiers de plus de 5 Mo

const COLUMNS = 5
const COL_WIDTH = 320
const GAP = 24

const EXT_MIME = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
  svg: 'image/svg+xml', bmp: 'image/bmp', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
  ogv: 'video/ogg', mkv: 'video/x-matroska'
}
const isVideo = ext => (EXT_MIME[ext] || '').startsWith('video/')
const isImage = ext => (EXT_MIME[ext] || '').startsWith('image/')

// Interface en français, traduite en anglais pour les autres langues.
const EN = {
  'Nouveau moodboard': 'New moodboard',
  'Nom': 'Name',
  'Ex. : Déco salon': 'e.g. Living room',
  'Créer': 'Create',
  'Partager ce moodboard par lien': 'Share this moodboard as a link',
  'Exporter ce moodboard en page web': 'Export this moodboard as a web page',
  'Partager le moodboard par lien': 'Share moodboard as a link',
  'Exporter le moodboard en page web': 'Export moodboard as a web page',
  'Exporter en page web': 'Export as a web page',
  'Partager par lien': 'Share as a link',
  'Moodboard introuvable : ': 'Moodboard not found: ',
  'Moodboard : ': 'Moodboard: ',
  'ce fichier n’est ni une image ni une vidéo reconnue': 'this file is not a supported image or video',
  ' a échoué': ' failed',
  'Moodboard : téléchargement de la vidéo…': 'Moodboard: downloading video…',
  'aucune vidéo téléchargée': 'no video was downloaded',
  'refusé': 'refused',
  'inconnu': 'unknown',
  'moodboard introuvable': 'moodboard not found',
  'fichier trop lourd': 'file too large',
  'adresse invalide': 'invalid address',
  'Ce moodboard est vide.': 'This moodboard is empty.',
  '▶ vidéo trop longue pour le lien': '▶ video too long for the link',
  'vidéo trop longue pour le lien': 'video too long for the link',
  'vidéo trop lourde pour le lien': 'video too large for the link',
  'Moodboard : préparation du partage…': 'Moodboard: preparing to share…',
  'le plugin « Share Note » n’est pas activé': 'the "Share Note" plugin is not enabled',
  'le moodboard met trop de temps à s’afficher': 'the moodboard is taking too long to render',
  'Moodboard : création de la page web…': 'Moodboard: creating the web page…',
  'export impossible sur ce type de coffre': 'export is not supported for this type of vault',
  'Page web créée : envoie ce fichier à qui tu veux.': 'Web page created. Send this file to anyone.',
  'Vidéo ajoutée à « %s »': 'Video added to "%s"',
  'Vidéo Instagram non téléchargeable : rien n’a été ajouté.': 'The Instagram video could not be downloaded, so nothing was added.',
  'Vidéo non téléchargeable : son lien a été ajouté à « %s »': 'Video could not be downloaded, so its link was added to "%s"',
  'Moodboard : le port %s est déjà pris, Firefox ne pourra rien envoyer. Un autre coffre Obsidian est peut-être ouvert.': 'Moodboard: port %s is already in use, so Firefox cannot send anything. Another vault may be open.'
}
const tr = (text, value) => (getLanguage() === 'fr' ? text : EN[text] || text).replace('%s', () => value)

const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('')
const isWebUrl = u => { try { return ['http:', 'https:'].includes(new URL(u).protocol) } catch { return false } }

function cleanName (name, fallback) {
  const cleaned = String(name || '')
    .replace(/[\\/:*?"<>|#^[\]\p{Cc}]/gu, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, 60)
    .replace(/^[. ]+|[. ]+$/g, '')
  return cleaned || fallback
}

// Le type réel vient des premiers octets : beaucoup de sites annoncent un type faux.
function sniff (buf) {
  const ascii = (a, b) => buf.toString('latin1', a, b)
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'jpg'
  if (ascii(1, 4) === 'PNG') return 'png'
  if (ascii(0, 4) === 'GIF8') return 'gif'
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp'
  if (ascii(4, 8) === 'ftyp') {
    const brand = ascii(8, 12)
    if (brand.startsWith('avi')) return 'avif'
    if (brand === 'qt  ') return 'mov'
    if (/^(heic|heix|mif1|msf1)$/.test(brand)) return null
    return 'mp4'
  }
  if (buf.readUInt32BE(0) === 0x1a45dfa3) return ascii(0, 64).includes('webm') ? 'webm' : 'mkv'
  if (ascii(0, 2) === 'BM') return 'bmp'
  if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)?(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(buf.toString('utf8', 0, 1000))) return 'svg'
  return null
}

const toArrayBuffer = buf => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)

function withTimeout (promise, ms, fallback) {
  return Promise.race([promise, new Promise(resolve => window.setTimeout(() => resolve(fallback), ms))])
}

// Largeur / hauteur d'un média, pour garder ses proportions sur le moodboard.
async function mediaSize (data, ext) {
  const url = URL.createObjectURL(new Blob([data], { type: EXT_MIME[ext] }))
  try {
    return await withTimeout(new Promise(resolve => {
      if (isVideo(ext)) {
        const v = activeDocument.createElement('video')
        v.preload = 'metadata'
        v.onloadedmetadata = () => resolve({ w: v.videoWidth || 16, h: v.videoHeight || 9 })
        v.onerror = () => resolve({ w: 16, h: 9 })
        v.src = url
      } else {
        const i = new Image()
        i.onload = () => resolve({ w: i.naturalWidth || 1, h: i.naturalHeight || 1 })
        i.onerror = () => resolve({ w: 1, h: 1 })
        i.src = url
      }
    }), 8000, { w: 4, h: 3 })
  } finally {
    URL.revokeObjectURL(url)
  }
}

// Une image fixe de la vidéo, utilisée quand elle est trop lourde pour le lien.
async function videoPoster (data, ext) {
  const url = URL.createObjectURL(new Blob([data], { type: EXT_MIME[ext] }))
  try {
    return await withTimeout(new Promise(resolve => {
      const v = activeDocument.createElement('video')
      v.muted = true
      v.preload = 'auto'
      v.onloadeddata = () => { v.currentTime = Math.min(1, (v.duration || 0) / 3) }
      v.onseeked = () => {
        const scale = Math.min(1, 1280 / v.videoWidth)
        const c = activeDocument.createElement('canvas')
        c.width = Math.round(v.videoWidth * scale)
        c.height = Math.round(v.videoHeight * scale)
        c.getContext('2d').drawImage(v, 0, 0, c.width, c.height)
        resolve(c.toDataURL('image/jpeg', 0.8))
      }
      v.onerror = () => resolve(null)
      v.src = url
    }), 10000, null)
  } finally {
    URL.revokeObjectURL(url)
  }
}

// Place une carte dans la colonne la plus courte, sans rien recouvrir.
function findSpot (nodes, h) {
  const cards = nodes.filter(n => n.type !== 'group')
  let best = null
  for (let c = 0; c < COLUMNS; c++) {
    const x = c * (COL_WIDTH + GAP)
    const y = cards
      .filter(n => n.x < x + COL_WIDTH + GAP / 2 && n.x + n.width > x - GAP / 2)
      .reduce((max, n) => Math.max(max, n.y + n.height + GAP), 0)
    if (!best || y < best.y) best = { x, y }
  }
  return { x: best.x, y: best.y, width: COL_WIDTH, height: h }
}

const CANVAS_COLORS = { 1: '#e5484d', 2: '#f08c2e', 3: '#e6c229', 4: '#46a758', 5: '#22b8cf', 6: '#8e6fd8' }
const colorOf = c => CANVAS_COLORS[c] || (/^#[0-9a-f]{3,8}$/i.test(c || '') ? c : null)

function youtubeId (url) {
  try {
    const u = new URL(url)
    const host = u.hostname.replace(/^(www|m|music)\./, '')
    const id = host === 'youtu.be'
      ? u.pathname.slice(1)
      : host === 'youtube.com' ? (u.searchParams.get('v') || (u.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)/) || [])[1]) : null
    return /^[\w-]{6,20}$/.test(id || '') ? id : null
  } catch { return null }
}

class NameModal extends Modal {
  constructor (app, done) { super(app); this.done = done }
  onOpen () {
    this.titleEl.setText(tr('Nouveau moodboard'))
    let value = ''
    const submit = () => {
      if (!value.trim()) return
      this.close()
      this.done(value)
    }
    new Setting(this.contentEl).setName(tr('Nom')).addText(t => {
      t.setPlaceholder(tr('Ex. : Déco salon')).onChange(v => { value = v })
      t.inputEl.addEventListener('keydown', e => { if (e.key === 'Enter') submit() })
      window.setTimeout(() => t.inputEl.focus(), 0)
    })
    new Setting(this.contentEl).addButton(b => b.setButtonText(tr('Créer')).setCta().onClick(submit))
  }
  onClose () { this.contentEl.empty() }
}

module.exports = class MoodboardPlugin extends Plugin {
  async onload () {
    this.queue = Promise.resolve()
    this.children = new Set()
    this.converted = new Map()

    this.addRibbonIcon('layout-dashboard', tr('Nouveau moodboard'), () => this.promptNew())
    this.addCommand({ id: 'new', name: tr('Nouveau moodboard'), callback: () => this.promptNew() })

    const onBoard = fn => checking => {
      const file = this.app.workspace.getActiveFile()
      if (!file || file.extension !== 'canvas') return false
      if (!checking) this.run(fn(file))
      return true
    }
    this.addCommand({ id: 'share', name: tr('Partager ce moodboard par lien'), checkCallback: onBoard(f => this.shareLink(f)) })
    this.addCommand({ id: 'export', name: tr('Exporter ce moodboard en page web'), checkCallback: onBoard(f => this.exportHtml(f)) })

    this.registerEvent(this.app.workspace.on('file-menu', (menu, file) => {
      if (!(file instanceof TFile) || file.extension !== 'canvas') return
      menu.addItem(i => i.setIcon('globe').setTitle(tr('Partager le moodboard par lien')).onClick(() => this.run(this.shareLink(file))))
      menu.addItem(i => i.setIcon('file-down').setTitle(tr('Exporter le moodboard en page web')).onClick(() => this.run(this.exportHtml(file))))
    }))

    // Boutons en haut à droite de chaque moodboard ouvert.
    const addButtons = () => this.app.workspace.getLeavesOfType('canvas').forEach(leaf => {
      const view = leaf.view
      if (view.moodboardButtons || !view.addAction) return
      view.moodboardButtons = [
        view.addAction('file-down', tr('Exporter en page web'), () => view.file && this.run(this.exportHtml(view.file))),
        view.addAction('globe', tr('Partager par lien'), () => view.file && this.run(this.shareLink(view.file)))
      ]
    })
    this.registerEvent(this.app.workspace.on('layout-change', addButtons))
    this.app.workspace.onLayoutReady(addButtons)
    this.register(() => this.app.workspace.getLeavesOfType('canvas').forEach(leaf => {
      (leaf.view.moodboardButtons || []).forEach(b => b.remove())
      delete leaf.view.moodboardButtons
    }))

    // Rendu d'un moodboard dans une note : c'est ce que Share Note publie.
    this.registerMarkdownCodeBlockProcessor('moodboard', async (source, el) => {
      const file = this.app.vault.getAbstractFileByPath(source.trim())
      if (!(file instanceof TFile)) return void el.setText(tr('Moodboard introuvable : ') + source.trim())
      const board = await this.renderBoard(file, (f, ext) => this.shareableMedia(f, ext))
      board.dataset.ready = '1'
      el.appendChild(board)
    })

    this.startServer()
  }

  onunload () {
    if (this.server) {
      this.server.close()
      this.server.closeAllConnections?.()
    }
    this.children.forEach(c => c.kill())
    // Libère la mémoire des vidéos converties pour le partage.
    this.converted.forEach(job => job.then(({ src }) => {
      if (src?.startsWith('blob:')) URL.revokeObjectURL(src)
    }, () => {}))
  }

  run (promise) {
    return promise.catch(e => {
      console.error('[Moodboard]', e)
      new Notice(tr('Moodboard : ') + e.message, 8000)
    })
  }

  /* ---------- Moodboards ---------- */

  boards () {
    return this.app.vault.getFiles()
      .filter(f => f.extension === 'canvas')
      .sort((a, b) => b.stat.mtime - a.stat.mtime)
      .map(f => ({ path: f.path, name: f.basename }))
  }

  async ensureFolder (folder) {
    let current = ''
    for (const part of folder.split('/')) {
      current = current ? current + '/' + part : part
      if (!this.app.vault.getAbstractFileByPath(current)) {
        await this.app.vault.createFolder(current).catch(e => {
          if (!/exist/i.test(e.message)) throw e
        })
      }
    }
  }

  freePath (folder, name, ext) {
    let p = normalizePath(`${folder}/${name}.${ext}`)
    for (let i = 2; this.app.vault.getAbstractFileByPath(p); i++) p = normalizePath(`${folder}/${name} ${i}.${ext}`)
    return p
  }

  async createBoard (name) {
    const clean = cleanName(name, 'Moodboard')
    const existing = this.app.vault.getAbstractFileByPath(normalizePath(`${ROOT}/${clean}.canvas`))
    if (existing instanceof TFile) return existing
    await this.ensureFolder(ROOT)
    return this.app.vault.create(normalizePath(`${ROOT}/${clean}.canvas`), JSON.stringify({ nodes: [], edges: [] }, null, '\t'))
  }

  promptNew () {
    new NameModal(this.app, name => this.run((async () => {
      const file = await this.createBoard(name)
      await this.app.workspace.getLeaf(false).openFile(file)
    })())).open()
  }

  // Les ajouts passent un par un, sinon deux envois rapides s'écraseraient.
  addNode (board, makeNode) {
    const job = this.queue.then(async () => {
      // Moodboard ouvert : on ajoute la carte comme le ferait l'utilisateur, ce qui
      // préserve ses modifications en cours et celles reçues en direct via Relay.
      const open = this.app.workspace.getLeavesOfType('canvas').map(l => l.view)
        .find(v => v.file === board && v.canvas?.importData && !v.canvas.readonly)
      if (open) {
        const node = makeNode(open.canvas.getData().nodes)
        open.canvas.importData({ nodes: [node], edges: [] })
        if (open.canvas.nodes.has(node.id)) {
          open.canvas.requestSave()
          return open.save()
        }
      }
      const views = () => this.app.workspace.getLeavesOfType('canvas').map(l => l.view).filter(v => v.file === board && v.canvas)
      // Enregistre d'abord ce que l'utilisateur vient de modifier à l'écran.
      for (const view of views()) if (view.dirty !== false && view.save) await view.save()
      let id
      await this.app.vault.process(board, text => {
        const data = text.trim() ? JSON.parse(text) : {}
        data.nodes = data.nodes || []
        data.edges = data.edges || []
        const node = makeNode(data.nodes)
        id = node.id
        data.nodes.push(node)
        return JSON.stringify(data, null, '\t')
      })
      // La vue recharge le fichier avec un léger retard : sans cette attente, elle
      // pourrait réécrire son ancien contenu par-dessus l'ajout.
      for (let i = 0; i < 60 && views().some(v => !v.canvas.nodes.has(id)); i++) await sleep(50)
    })
    this.queue = job.catch(() => {})
    return job
  }

  async addMedia (board, buf, meta) {
    const ext = buf.length > 16 ? sniff(buf) : null
    if (!ext) throw new Error(tr('ce fichier n’est ni une image ni une vidéo reconnue'))
    const data = toArrayBuffer(buf)
    // À côté du moodboard : dans un dossier partagé, les médias sont ainsi partagés aussi.
    const parent = board.parent && !board.parent.isRoot() ? board.parent.path + '/' : ''
    const folder = normalizePath(`${parent}${MEDIA}/${board.basename}`)
    await this.ensureFolder(folder)
    const size = await mediaSize(data, ext)
    // Nom unique : à plusieurs, deux envois simultanés ne doivent pas se gêner.
    const file = await this.app.vault.createBinary(this.freePath(folder, `${cleanName(meta.title, 'media')} ${newId().slice(0, 6)}`, ext), data)
    const height = Math.max(60, Math.min(1400, Math.round(COL_WIDTH * size.h / size.w)))
    await this.addNode(board, nodes => ({ id: newId(), type: 'file', file: file.path, ...findSpot(nodes, height) }))
    return file
  }

  async addLink (board, url) {
    await this.addNode(board, nodes => ({ id: newId(), type: 'link', url, ...findSpot(nodes, youtubeId(url) ? 180 : 400) }))
  }

  /* ---------- Vidéos en flux (YouTube, X, TikTok…) ---------- */

  // Obsidian peut avoir été lancé avec un PATH antérieur à l'installation des outils.
  toolEnv () {
    const winget = path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet')
    const dirs = [path.join(winget, 'Links')]
    try {
      for (const p of fs.readdirSync(path.join(winget, 'Packages'))) {
        if (!/^(yt-dlp\.|DenoLand\.Deno_|Gyan\.FFmpeg_)/.test(p)) continue
        const root = path.join(winget, 'Packages', p)
        dirs.push(root)
        // ffmpeg est rangé dans un sous-dossier dont le nom change à chaque version.
        for (const sub of fs.readdirSync(root)) {
          const bin = path.join(root, sub, 'bin')
          if (fs.existsSync(bin)) dirs.push(bin)
        }
      }
    } catch { /* winget absent : le PATH suffit */ }
    const env = { ...process.env }
    const key = Object.keys(env).find(k => k.toUpperCase() === 'PATH') || 'PATH'
    env[key] = [...dirs, env[key]].join(path.delimiter)
    return { env, find: exe => dirs.map(d => path.join(d, exe)).find(f => fs.existsSync(f)) || exe }
  }

  runTool (exe, args) {
    const { env, find } = this.toolEnv()
    return new Promise((resolve, reject) => {
      const child = spawn(find(exe), args, { windowsHide: true, env, stdio: ['ignore', 'pipe', 'pipe'] })
      this.children.add(child)
      let out = ''
      let err = ''
      child.stdout.on('data', d => { out = (out + d).slice(-5000) })
      child.stderr.on('data', d => { err = (err + d).slice(-2000) })
      child.on('error', e => { this.children.delete(child); reject(e) })
      child.on('close', code => {
        this.children.delete(child)
        code === 0 ? resolve(out) : reject(new Error(err.trim() || exe + tr(' a échoué')))
      })
    })
  }

  async addStream (board, url, title) {
    const notice = new Notice(tr('Moodboard : téléchargement de la vidéo…'), 0)
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'moodboard-'))
    try {
      await this.runTool('yt-dlp.exe', [
        '--ignore-config', '--no-playlist', '--no-progress', '--max-filesize', '500M',
        '-f', 'bv*[height<=1080][vcodec^=avc1]+ba[ext=m4a]/b[height<=1080][ext=mp4]/bv*[height<=1080]+ba/b',
        '--merge-output-format', 'mp4', '-o', path.join(dir, 'video.%(ext)s'), '--', url
      ])
      const done = (await fs.promises.readdir(dir)).find(f => /^video\.(mp4|webm|mkv|mov)$/.test(f))
      if (!done) throw new Error(tr('aucune vidéo téléchargée'))
      await this.addMedia(board, await fs.promises.readFile(path.join(dir, done)), { title })
      new Notice(tr('Vidéo ajoutée à « %s »', board.basename))
    } catch (e) {
      console.error('[Moodboard]', e)
      // Une carte Instagram n'afficherait que la fenêtre de connexion.
      if (/(^|\.)instagram\.com$/.test(new URL(url).hostname)) {
        new Notice(tr('Vidéo Instagram non téléchargeable : rien n’a été ajouté.'), 8000)
        return
      }
      await this.addLink(board, url)
      new Notice(tr('Vidéo non téléchargeable : son lien a été ajouté à « %s »', board.basename), 8000)
    } finally {
      notice.hide()
      await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {})
    }
  }

  /* ---------- Réception depuis Firefox ---------- */

  startServer () {
    this.server = http.createServer((req, res) => {
      this.handle(req).then(
        body => this.reply(res, 200, body),
        e => {
          if (!e.status) console.error('[Moodboard]', e)
          this.reply(res, e.status || 500, { error: e.message })
        }
      )
    })
    this.server.requestTimeout = 0
    this.server.on('error', e => {
      console.error('[Moodboard]', e)
      new Notice(e.code === 'EADDRINUSE'
        ? tr('Moodboard : le port %s est déjà pris, Firefox ne pourra rien envoyer. Un autre coffre Obsidian est peut-être ouvert.', PORT)
        : tr('Moodboard : ') + e.message, 10000)
    })
    this.server.listen(PORT, '127.0.0.1')
  }

  reply (res, status, body) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', Connection: 'close' })
    res.end(JSON.stringify(body))
  }

  async handle (req) {
    const fail = (status, message) => Object.assign(new Error(message), { status })
    // Un site web ne doit pas pouvoir parler au plugin : il ne peut ni poser cet
    // en-tête sans autorisation CORS (jamais accordée), ni falsifier Host ou Origin.
    if (req.headers.host !== `127.0.0.1:${PORT}`) throw fail(403, tr('refusé'))
    if (/^https?:|^null$/i.test(req.headers.origin || '')) throw fail(403, tr('refusé'))
    if (req.headers['x-moodboard'] !== '1') throw fail(403, tr('refusé'))

    const url = new URL(req.url, `http://127.0.0.1:${PORT}`)
    const q = url.searchParams
    const route = `${req.method} ${url.pathname}`

    if (route === 'GET /boards') return { boards: this.boards() }
    if (req.method !== 'POST') throw fail(404, tr('inconnu'))

    if (route === 'POST /boards') {
      const file = await this.createBoard(q.get('name'))
      return { path: file.path, name: file.basename }
    }

    const board = this.app.vault.getAbstractFileByPath(normalizePath(q.get('board') || ''))
    if (!(board instanceof TFile) || board.extension !== 'canvas') throw fail(404, tr('moodboard introuvable'))

    if (route === 'POST /media') {
      const chunks = []
      let size = 0
      for await (const chunk of req) {
        size += chunk.length
        if (size > MAX_BODY) throw fail(413, tr('fichier trop lourd'))
        chunks.push(chunk)
      }
      const file = await this.addMedia(board, Buffer.concat(chunks), { title: q.get('title') })
      return { file: file.path }
    }
    if (route === 'POST /stream' || route === 'POST /link') {
      const target = q.get('url')
      if (!isWebUrl(target)) throw fail(400, tr('adresse invalide'))
      if (route === 'POST /link') await this.addLink(board, target)
      else void this.run(this.addStream(board, target, q.get('title')))
      return { ok: true }
    }
    throw fail(404, tr('inconnu'))
  }

  /* ---------- Rendu et partage ---------- */

  // Styles en ligne uniquement : le rendu doit rester identique hors d'Obsidian.
  async renderBoard (file, resolveMedia) {
    const text = await this.app.vault.read(file)
    const data = text.trim() ? JSON.parse(text) : {}
    const nodes = data.nodes || []
    const root = createDiv({ attr: { style: 'container-type:inline-size;width:100%;position:relative' } })
    if (!nodes.length) {
      root.setText(tr('Ce moodboard est vide.'))
      return root
    }
    const pad = 20
    const minX = Math.min(...nodes.map(n => n.x)) - pad
    const minY = Math.min(...nodes.map(n => n.y)) - pad
    const W = Math.max(...nodes.map(n => n.x + n.width)) + pad - minX
    const H = Math.max(...nodes.map(n => n.y + n.height)) + pad - minY
    const u = px => (px / W * 100).toFixed(4) + 'cqw' // unité relative à la largeur du moodboard
    const stage = root.createDiv()
    stage.style.cssText = `position:relative;width:100%;height:${u(H)}`

    const ordered = [...nodes.filter(n => n.type === 'group'), ...nodes.filter(n => n.type !== 'group')]
    for (const n of ordered) {
      const color = colorOf(n.color)
      const box = stage.createDiv()
      box.style.cssText = `position:absolute;left:${u(n.x - minX)};top:${u(n.y - minY)};width:${u(n.width)};height:${u(n.height)};` +
        `box-sizing:border-box;border-radius:${u(8)};overflow:hidden;font-size:${u(16)};line-height:1.4;`
      const card = () => { box.style.cssText += `border:${u(2)} solid ${color || 'rgba(128,128,128,.35)'};padding:${u(12)};overflow:auto;` }
      const linkTo = (href, label) => {
        box.createEl('a', { text: label, href, cls: 'external-link', attr: { style: 'word-break:break-word' } })
      }

      if (n.type === 'group') {
        box.style.cssText += `border:${u(2)} solid ${color || 'rgba(128,128,128,.5)'};background:${color ? color + '1a' : 'rgba(128,128,128,.08)'};`
        if (n.label) {
          const label = box.createDiv({ text: n.label })
          label.style.cssText = `padding:${u(8)} ${u(12)};font-weight:600;font-size:${u(20)}`
        }
      } else if (n.type === 'text') {
        card()
        await MarkdownRenderer.render(this.app, n.text || '', box, file.path, this)
      } else if (n.type === 'link') {
        const yt = youtubeId(n.url)
        if (yt) {
          box.createEl('iframe', { attr: { src: `https://www.youtube-nocookie.com/embed/${yt}`, allowfullscreen: 'true', style: 'width:100%;height:100%;border:0' } })
        } else {
          card()
          if (isWebUrl(n.url)) linkTo(n.url, n.url)
        }
      } else if (n.type === 'file') {
        const f = this.app.vault.getAbstractFileByPath(n.file)
        const ext = f instanceof TFile ? f.extension.toLowerCase() : ''
        const fill = 'width:100%;height:100%;display:block;margin:0;max-width:none;object-fit:contain'
        if (isImage(ext) || isVideo(ext)) {
          const { src, poster, video } = await resolveMedia(f, ext)
          if (src && (video || isVideo(ext))) {
            const v = box.createEl('video', { attr: { src, controls: 'true', playsinline: 'true', preload: 'metadata' } })
            v.style.cssText = fill
          } else if (src || poster) {
            const i = box.createEl('img', { attr: { src: src || poster } })
            i.style.cssText = fill
            if (!src) {
              const tag = box.createDiv({ text: tr('▶ vidéo trop longue pour le lien') })
              tag.style.cssText = `position:absolute;left:${u(8)};bottom:${u(8)};padding:${u(4)} ${u(8)};border-radius:${u(6)};background:rgba(0,0,0,.7);color:#fff;font-size:${u(13)}`
            }
          } else {
            card()
            box.createDiv({ text: '▶ ' + f.basename })
          }
        } else if (ext === 'md') {
          card()
          const md = (await this.app.vault.cachedRead(f)).replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '')
          await MarkdownRenderer.render(this.app, md, box, f.path, this)
        } else {
          card()
          box.createDiv({ text: n.file.split('/').pop() })
        }
      }
    }
    return root
  }

  // Share Note n'accepte que jpg, png, webp, svg, gif et webm, 5 Mo maximum par fichier.
  // Le reste est converti ; les résultats sont gardés pour la session.
  shareableMedia (f, ext) {
    const heavy = f.stat.size > SHARE_LIMIT
    const direct = /^(jpe?g|png|webp|svg)$/.test(ext) || (/^(gif|webm)$/.test(ext) && !heavy)
    if (direct) return { src: this.app.vault.getResourcePath(f) }
    const key = `${f.path}|${f.stat.mtime}`
    if (!this.converted.has(key)) {
      this.converted.set(key, isVideo(ext) || ext === 'gif' ? this.toWebm(f, ext) : this.toWebp(f, ext))
    }
    return this.converted.get(key)
  }

  async toWebp (f, ext) {
    const bitmap = await createImageBitmap(new Blob([await this.app.vault.readBinary(f)], { type: EXT_MIME[ext] }))
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height))
    const c = activeDocument.createElement('canvas')
    c.width = Math.max(1, Math.round(bitmap.width * scale))
    c.height = Math.max(1, Math.round(bitmap.height * scale))
    c.getContext('2d').drawImage(bitmap, 0, 0, c.width, c.height)
    return { src: c.toDataURL('image/webp', 0.85) }
  }

  async toWebm (f, ext) {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'moodboard-'))
    try {
      const input = this.app.vault.adapter.getFullPath(f.path)
      const seconds = parseFloat(await this.runTool('ffprobe.exe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', input]))
      if (!(seconds > 0 && seconds <= 120)) throw new Error(tr('vidéo trop longue pour le lien'))
      const kbps = Math.min(2500, Math.floor(SHARE_LIMIT * 8 * 0.8 / 1000 / seconds) - 64)
      const output = path.join(dir, 'out.webm')
      await this.runTool('ffmpeg.exe', [
        '-v', 'error', '-y', '-i', input, '-map', '0:v:0', '-map', '0:a:0?',
        '-vf', `scale=-2:'min(${kbps > 900 ? 720 : 480},ih)'`, '-pix_fmt', 'yuv420p',
        '-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '5', '-threads', '4',
        '-b:v', kbps + 'k', '-maxrate', Math.round(kbps * 1.2) + 'k', '-bufsize', kbps * 2 + 'k',
        '-c:a', 'libopus', '-b:a', '64k', '-ac', '2', output
      ])
      const data = await fs.promises.readFile(output)
      if (data.length > SHARE_LIMIT) throw new Error(tr('vidéo trop lourde pour le lien'))
      return { src: URL.createObjectURL(new Blob([data], { type: 'video/webm' })), video: true }
    } catch (e) {
      console.warn('[Moodboard] conversion', f.path, e)
      return ext === 'gif' ? this.toWebp(f, ext) : { poster: await videoPoster(await this.app.vault.readBinary(f), ext) }
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {})
    }
  }

  async shareLink (file) {
    const notice = new Notice(tr('Moodboard : préparation du partage…'), 0)
    try {
      await this.openShare(file)
    } finally {
      notice.hide()
    }
  }

  async openShare (file) {
    const commands = this.app.commands
    if (!this.app.plugins.plugins['share-note']) throw new Error(tr('le plugin « Share Note » n’est pas activé'))
    await this.ensureFolder(SHARES)
    const notePath = normalizePath(`${SHARES}/${file.basename}.md`)
    const block = '```moodboard\n' + file.path + '\n```\n'
    let note = this.app.vault.getAbstractFileByPath(notePath)
    if (!(note instanceof TFile)) note = await this.app.vault.create(notePath, block)
    else {
      // On garde les propriétés : elles contiennent l'adresse du lien déjà partagé.
      await this.app.vault.process(note, t => ((t.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n/) || [''])[0]) + block)
    }

    // Une note déjà ouverte garderait l'ancien rendu : on repart d'un onglet neuf.
    await this.renderBoard(file, (f, ext) => this.shareableMedia(f, ext)) // convertit les médias à l'avance
    this.app.workspace.getLeavesOfType('markdown').forEach(l => { if (l.view.file === note) l.detach() })
    const leaf = this.app.workspace.getLeaf('tab')
    await leaf.openFile(note, { active: true, state: { mode: 'preview' } })
    const deadline = Date.now() + 60000
    while (!leaf.view.containerEl.querySelector('.markdown-reading-view [data-ready="1"]')) {
      if (Date.now() > deadline) throw new Error(tr('le moodboard met trop de temps à s’afficher'))
      await sleep(150)
    }
    this.app.workspace.setActiveLeaf(leaf, { focus: true })
    commands.executeCommandById('share-note:share')
  }

  async exportHtml (file) {
    const notice = new Notice(tr('Moodboard : création de la page web…'), 0)
    try {
      const media = [] // les fichiers sont insérés à l'écriture, pour ne pas saturer la mémoire
      const board = await this.renderBoard(file, async (f, ext) => {
        media.push({ f, ext })
        return { src: `moodboard-media-${media.length - 1}-` }
      })
      const title = file.basename.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))
      const html = `<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>
:root{color-scheme:light dark}
body{margin:0;padding:24px;font-family:system-ui,sans-serif;background:light-dark(#f6f6f4,#1b1b1d);color:light-dark(#222,#ddd)}
h1{font-size:22px;margin:0 0 16px}
main{overflow-x:auto}main>div{min-width:900px}
main img{cursor:zoom-in}
dialog{border:0;padding:0;background:none;max-width:96vw;max-height:96vh}dialog::backdrop{background:rgba(0,0,0,.85)}
dialog img{max-width:96vw;max-height:96vh;display:block;cursor:zoom-out}
</style></head><body><h1>${title}</h1><main>${board.outerHTML}</main><dialog><img alt=""></dialog>
<script>
const d=document.querySelector('dialog');
document.querySelectorAll('main img').forEach(i=>i.onclick=()=>{d.firstChild.src=i.src;d.showModal()});
d.onclick=()=>d.close();
</script></body></html>`
      await this.ensureFolder(EXPORTS)
      const adapter = this.app.vault.adapter
      if (!(adapter instanceof FileSystemAdapter)) throw new Error(tr('export impossible sur ce type de coffre'))
      const target = adapter.getFullPath(normalizePath(`${EXPORTS}/${file.basename}.html`))
      const out = await fs.promises.open(target, 'w')
      try {
        for (const part of html.split(/(moodboard-media-\d+-)/)) {
          const m = part.match(/^moodboard-media-(\d+)-$/)
          if (!m) { await out.write(part); continue }
          const { f, ext } = media[Number(m[1])]
          await out.write(`data:${EXT_MIME[ext]};base64,`)
          await out.write(Buffer.from(await this.app.vault.readBinary(f)).toString('base64'))
        }
      } finally {
        await out.close()
      }
      new Notice(tr('Page web créée : envoie ce fichier à qui tu veux.'), 8000)
      require('electron').shell.showItemInFolder(target)
      return target
    } finally {
      notice.hide()
    }
  }
}
