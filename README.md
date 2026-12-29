# Moodboard Bridge

Right-click an image or video on a website in Firefox or Chrome and send it to the Canvas moodboard of your choice in Obsidian.

*[Version française plus bas](#français).*

## Features

- Send images and videos from Firefox or Chrome to any Canvas in your vault. Cards are arranged in columns without overlapping.
- Export a moodboard as a single, self-contained web page.
- Share a moodboard as a link, with the [Share Note](https://github.com/alangrainger/share-note) plugin.
- Works in folders shared with [Relay](https://relay.md), so several people can fill the same moodboard. Media is stored next to the Canvas, inside the shared folder.

The interface is in French or English. The browser extensions are in French only for now.

## Requirements

- Obsidian on desktop. Developed and tested on Windows.
- A browser extension, for Firefox or Chrome. Check the browser's store first ([Firefox Add-ons](https://addons.mozilla.org/firefox/addon/vers-mon-moodboard-obsidian/), or search for "Moodboard Bridge" on the [Chrome Web Store](https://chromewebstore.google.com)). If it is not listed there yet, it is still waiting for approval or submission, so install it manually:
  - **Firefox:** download the `.xpi` file from the [latest release](https://github.com/ElderWink/moodboard-bridge/releases/latest) and open it in Firefox. It may be older than the source: versions before 1.0.4 cannot save some Instagram videos. Its source is in [`firefox-extension`](firefox-extension).
  - **Chrome:** download `moodboard-chrome-1.0.1.zip` from the [latest release](https://github.com/ElderWink/moodboard-bridge/releases/latest) and extract it to a folder you will keep. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and select that folder. Its source is in [`chrome-extension`](chrome-extension).
- Optional: [yt-dlp](https://github.com/yt-dlp/yt-dlp), to save streamed videos. Without it, a link card is added instead (nothing is added for Instagram, where the card would only show a login page).
- Optional: [ffmpeg](https://ffmpeg.org), to convert videos when sharing as a link.

## Usage

1. Keep Obsidian open.
2. In your browser, right-click an image or video and select **Envoyer vers un moodboard**, then choose a moodboard.
3. To share, open the moodboard and use the two buttons at the top right.

## Disclosures

- **Local server.** While enabled, the plugin listens on `127.0.0.1:27183` to receive media from the browser extension. It is not reachable from other devices. Requests coming from websites are rejected.
- **Network use.** For Instagram videos, the browser extension first asks Instagram for the file, using your existing session on that site. For other streamed videos, or if that fails, the plugin runs yt-dlp, which contacts the website hosting the video. YouTube cards in shared boards are embedded from `youtube-nocookie.com`. Sharing as a link is done by the separate Share Note plugin, which uploads the board to its own service. The plugin itself has no telemetry.
- **External programs.** The plugin runs `yt-dlp`, `ffmpeg` and `ffprobe` if they are already installed. It never downloads or installs them.
- **Files outside the vault.** The plugin looks for these programs in the WinGet folder of your user account, and uses a temporary folder during downloads and conversions, deleted afterwards.
- **Accounts.** None are required. Share Note and Relay are optional third-party services with their own terms.

See also the [privacy policy](PRIVACY.md) of the browser extensions.

Only save media you have the right to use.

## Windows installer

The [latest release](https://github.com/ElderWink/moodboard-bridge/releases/latest) also contains `Moodboard-installation.zip`, a separate script that sets up Obsidian, a vault, the plugins and the Firefox extension in one go. For Chrome, it copies the extension to a permanent folder, which you then load yourself. It includes unmodified copies of Share Note (MIT, Alan Grainger) and Relay (MIT, No Instructions, LLC). Its source is in [`installer`](installer).

---

## Français

Clic droit sur une image ou une vidéo dans Firefox ou Chrome pour l'envoyer vers le moodboard (Canvas) de ton choix dans Obsidian.

**Installation simple (Windows) :** télécharge `Moodboard-installation.zip` depuis la [dernière version](https://github.com/ElderWink/moodboard-bridge/releases/latest), extrais-le, puis lance `INSTALLER.bat`. Le guide complet est dans `LISEZ-MOI.txt`.

**Extensions :** regarde d'abord dans la boutique de ton navigateur. Si l'extension n'y est pas encore, elle n'a pas encore été validée ou envoyée : installe-la à la main. Pour Firefox, ouvre le fichier `.xpi` de la dernière version avec Firefox.

**Chrome, à la main :** télécharge `moodboard-chrome-1.0.1.zip` depuis la dernière version et extrais-le dans un dossier à conserver. Dans `chrome://extensions`, active le **Mode développeur**, clique sur **Charger l'extension non empaquetée** et choisis ce dossier. Recharge ensuite les pages déjà ouvertes.

**Installation avec Claude Code :** copie le texte de [PROMPT.md](PROMPT.md).

## License

[MIT](LICENSE). Not affiliated with Obsidian, Mozilla or Google.
