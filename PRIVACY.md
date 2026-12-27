# Privacy policy: Moodboard Bridge browser extensions

*Last updated: 27 December 2026*

The Moodboard Bridge extensions for Firefox and Chrome send the image or video you right-click to the Obsidian app running on your own computer.

- **What is handled:** when you choose a moodboard in the right-click menu, the extension reads the selected image or video, the page title and, for streamed videos, the page address.
- **Where it goes:** only to the Moodboard Bridge plugin in Obsidian, at `http://127.0.0.1:27183`, an address on your own computer. To get the file, the extension requests it from the website that hosts it, with your existing session on that site.
- **What is never done:** nothing is sent to the developer or to a third party. There is no account, analytics, advertising or tracking, and no data is sold.
- **What is stored:** the Chrome extension keeps the list of your moodboard names in memory until the browser closes, to display the menu. The media itself is saved in your Obsidian vault.
- **Access to all websites:** needed to find the image or video under your cursor and download it, whatever the site.

For streamed videos, the Obsidian plugin may run yt-dlp on your computer, which contacts the website hosting the video.

Questions: https://github.com/ElderWink/moodboard-bridge/issues

---

## Français

Les extensions envoient l'image ou la vidéo sur laquelle tu fais un clic droit, le titre de la page et, pour les vidéos en flux, son adresse, uniquement à Obsidian sur ton propre ordinateur (`127.0.0.1`). Rien n'est envoyé au développeur ni à un tiers : pas de compte, de statistiques, de publicité ni de suivi. L'accès à tous les sites sert à trouver et à télécharger le média sous le curseur.
