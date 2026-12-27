# Installe Obsidian + Moodboard, ou les met à jour. Peut être relancé sans risque :
# les moodboards et les réglages déjà présents ne sont jamais écrasés.
param([switch]$FichiersSeulement) # sans logiciels ni ouverture de fenêtres
$ErrorActionPreference = 'Stop'
$ExtensionId = '{474b290d-0129-4b52-a53c-fe283ec257e5}'
$Coffre = Join-Path $env:USERPROFILE 'Obsidian\Moodboard'
$Paquet = Split-Path $PSScriptRoot -Parent
$Utf8 = New-Object Text.UTF8Encoding $false
$Problemes = @()

function Write-Etape($t) { Write-Host "`n== $t" -ForegroundColor Cyan }
function Save-Texte($chemin, $texte) { [IO.File]::WriteAllText($chemin, $texte, $Utf8) }
function Find-Exe($chemins) { $chemins | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1 }
function Find-Obsidian {
  Find-Exe "$env:LOCALAPPDATA\Programs\Obsidian\Obsidian.exe", "$env:LOCALAPPDATA\Obsidian\Obsidian.exe", "$env:ProgramFiles\Obsidian\Obsidian.exe"
}

try {
  if (-not $FichiersSeulement) {
    while (Get-Process Obsidian -ErrorAction SilentlyContinue) {
      Read-Host "`nFerme Obsidian, puis appuie sur Entrée" | Out-Null
    }
    Write-Etape 'Logiciels (quelques minutes la première fois)'
    if (Get-Command winget -ErrorAction SilentlyContinue) {
      $ids = @('yt-dlp.yt-dlp')
      if (-not (Find-Obsidian)) { $ids = @('Obsidian.Obsidian') + $ids }
      foreach ($id in $ids) {
        Write-Host "   $id"
        winget install --id $id -e --source winget --silent --accept-package-agreements --accept-source-agreements --disable-interactivity | Out-Null
      }
      winget list --id yt-dlp.yt-dlp -e --accept-source-agreements | Out-Null
      if ($LASTEXITCODE -ne 0) { $Problemes += "yt-dlp ne s'est pas installé : les vidéos YouTube, X, etc. seront ajoutées sous forme de lien." }
    } else {
      $Problemes += 'winget est absent : installe « App Installer » depuis le Microsoft Store, puis relance.'
    }
    if (-not (Find-Obsidian)) { $Problemes += 'Obsidian ne s''est pas installé : télécharge-le sur https://obsidian.md puis relance.' }
  }

  Write-Etape 'Coffre et plugins'
  $conf = Join-Path $Coffre '.obsidian'
  foreach ($p in 'moodboard-bridge', 'share-note', 'system3-relay') {
    $dest = Join-Path $conf "plugins\$p"
    New-Item -ItemType Directory -Force $dest | Out-Null
    Copy-Item (Join-Path $PSScriptRoot "$p\*") $dest -Force
  }
  # Réglages de Share Note : seulement s'il n'y en a pas, ils contiennent la clé de chacun.
  $reglages = Join-Path $conf 'plugins\share-note\data.json'
  if (-not (Test-Path $reglages)) { Save-Texte $reglages '{"noteWidth":"1600px","shareUnencrypted":false,"shareStyleChosen":true}' }

  $liste = Join-Path $conf 'community-plugins.json'
  $actifs = @()
  if (Test-Path $liste) { $actifs = @([IO.File]::ReadAllText($liste) | ConvertFrom-Json | ForEach-Object { $_ }) }
  $actifs = @($actifs + 'moodboard-bridge' + 'share-note' + 'system3-relay' | Select-Object -Unique)
  Save-Texte $liste (ConvertTo-Json -InputObject $actifs)

  $boards = Join-Path $Coffre 'Moodboards'
  New-Item -ItemType Directory -Force $boards | Out-Null
  if (-not (Get-ChildItem $Coffre -Recurse -Filter *.canvas)) {
    Save-Texte (Join-Path $boards 'Mon moodboard.canvas') '{"nodes":[],"edges":[]}'
  }

  # Ajoute le coffre à la liste d'Obsidian, en gardant les autres.
  $fichier = Join-Path $env:APPDATA 'obsidian\obsidian.json'
  New-Item -ItemType Directory -Force (Split-Path $fichier) | Out-Null
  $json = New-Object PSObject
  if (Test-Path $fichier) {
    Copy-Item $fichier "$fichier.sauvegarde" -Force
    $json = [IO.File]::ReadAllText($fichier) | ConvertFrom-Json
  }
  if (-not $json.PSObject.Properties['vaults']) { $json | Add-Member vaults (New-Object PSObject) }
  $connu = $json.vaults.PSObject.Properties | Where-Object { $_.Value.path -eq $Coffre }
  if (-not $connu) {
    $id = [guid]::NewGuid().ToString('N').Substring(0, 16)
    $ts = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    $json.vaults | Add-Member $id ([pscustomobject]@{ path = $Coffre; ts = $ts; open = $true })
    Save-Texte $fichier (ConvertTo-Json $json -Depth 20 -Compress)
  }
  Write-Host "   $Coffre"

  Write-Etape 'Extensions Firefox et Chrome'
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $xpi = $null
  foreach ($f in Get-ChildItem $Paquet -Filter *.xpi) {
    $zip = [IO.Compression.ZipFile]::OpenRead($f.FullName)
    try {
      $lecteur = New-Object IO.StreamReader ($zip.GetEntry('manifest.json').Open())
      $bon = $lecteur.ReadToEnd().Contains($ExtensionId)
      $lecteur.Dispose()
      $signe = [bool]($zip.Entries | Where-Object { $_.FullName -like 'META-INF/*' })
    } finally { $zip.Dispose() }
    if ($bon -and $signe) { $xpi = $f.FullName }
    else { $Problemes += "$($f.Name) n'est pas la bonne extension, ou n'est pas signée par Mozilla : ignorée." }
  }
  # Chrome n'accepte pas d'installation automatique : on dépose l'extension dans
  # un dossier fixe, que l'utilisateur charge lui-même (voir LISEZ-MOI.txt).
  $sourceChrome = Join-Path $Paquet 'Extension Chrome'
  $dossierChrome = Join-Path $env:USERPROFILE 'Obsidian\Extension Chrome'
  if (Test-Path -LiteralPath $sourceChrome) {
    New-Item -ItemType Directory -Force $dossierChrome | Out-Null
    Copy-Item (Join-Path $sourceChrome '*') $dossierChrome -Force
    Write-Host "   Chrome : $dossierChrome"
  }
  $chrome = Find-Exe "$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe", "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
  $firefox = Find-Exe "$env:ProgramFiles\Mozilla Firefox\firefox.exe", "${env:ProgramFiles(x86)}\Mozilla Firefox\firefox.exe", "$env:LOCALAPPDATA\Mozilla Firefox\firefox.exe"
  if (-not $firefox -and -not $chrome) { $Problemes += 'Ni Firefox ni Chrome trouvé : installe l''un des deux, puis relance.' }
  if ($firefox -and -not $xpi) { $Problemes += 'Le fichier .xpi signé manque : mets-le à côté de INSTALLER.bat, puis relance.' }
  if ($xpi) { Write-Host "   $(Split-Path $xpi -Leaf)" }

  if (-not $FichiersSeulement) {
    if (Find-Obsidian) { Start-Process 'obsidian://open?vault=Moodboard' }
    if ($firefox -and $xpi) { Start-Process $firefox "`"$xpi`"" }
    Write-Host "`nIl te reste à faire :" -ForegroundColor Green
    Write-Host '  1. Dans Obsidian : « Faire confiance à l''auteur et activer les plugins ».'
    if ($firefox) { Write-Host '  2. Dans Firefox : « Ajouter ».' }
    if ($chrome) { Write-Host '  Pour Chrome : suis la partie « CHROME » de LISEZ-MOI.txt.' }
  }
} catch {
  $Problemes += "Erreur : $($_.Exception.Message)"
}

if ($Problemes) {
  Write-Host "`nÀ régler :" -ForegroundColor Yellow
  $Problemes | ForEach-Object { Write-Host "  - $_" -ForegroundColor Yellow }
  exit 1
}
Write-Host "`nTerminé." -ForegroundColor Green
exit 0
