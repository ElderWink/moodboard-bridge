# Installer avec Claude Code (Windows)

Copie tout le texte ci-dessous dans [Claude Code](https://claude.com/claude-code).

```
Installe-moi Moodboard Bridge (Windows) : je veux envoyer des images de Firefox
vers un moodboard Obsidian, partagé en direct avec un ami.

1. Télécharge dans un nouveau dossier :
   https://github.com/ElderWink/moodboard-bridge/releases/latest/download/Moodboard-installation.zip
   Extrais-le, lis LISEZ-MOI.txt et fichiers\installer.ps1, puis explique-moi
   en bref ce que ça va faire avant de lancer quoi que ce soit.
2. Vérifie que Firefox est installé. Sinon, propose-moi de l'installer.
3. Regarde dans %APPDATA%\obsidian\obsidian.json si j'ai déjà un coffre qui
   contient un dossier « Moodboard commun ».
   - Si oui : ne lance PAS l'installateur. Demande-moi de fermer Obsidian,
     copie fichiers\moodboard-bridge dans .obsidian\plugins de ce coffre,
     ajoute "moodboard-bridge" à community-plugins.json sans retirer les
     autres, et installe yt-dlp.yt-dlp avec winget.
   - Si non : demande-moi de fermer Obsidian, puis lance fichiers\installer.ps1.
4. N'écrase et ne supprime aucune de mes notes ni aucun réglage.
5. Ouvre Obsidian, dis-moi de cliquer sur « Faire confiance à l'auteur et
   activer les plugins », puis vérifie que http://127.0.0.1:27183/boards
   répond avec l'en-tête « X-Moodboard: 1 ».
6. Si l'extension n'est pas dans Firefox, ouvre le fichier .xpi du dossier avec
   Firefox et dis-moi de cliquer sur « Ajouter ».
7. Guide-moi pour me connecter à Relay et rejoindre le dossier partagé, en
   suivant LISEZ-MOI.txt. Je collerai la clé moi-même dans Obsidian : ne me la
   demande pas ici.
```
