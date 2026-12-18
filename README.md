# Rare Sniffer

> **Nouvelle session Claude Code ?** Lis d'abord [MANIFESTO.md](MANIFESTO.md) (direction artistique et ligne directrice), puis [docs/DESIGN-GUIDE.md](docs/DESIGN-GUIDE.md).

Analyseur d'espace disque local en treemap, inspiré du principe de SpaceSniffer, avec une interface noir et blanc.

## Fonctions (V1)
- Accueil avec les lecteurs (espace libre / total) ou un dossier au choix, glisser-déposer accepté.
- Scan rapide en parallèle dans un processus séparé (64 dossiers à la fois, pool d'I/O élargi). La carte se remplit en direct pendant le scan.
- Treemap imbriquée (algorithme « squarified ») dessinée en Canvas, avec animations : apparition des blocs, zoom façon caméra, survol.
- Navigation : clic pour entrer, molette pour zoomer / dézoomer, Retour arrière ou Échap pour remonter, fil d'Ariane cliquable.
- Filtre : `*.mp4`, `>100mo`, `size > 2 go`, `age > 1 an`, `modif < 30 j`, exclusion avec `!*.tmp`. Combiner avec `;`.
- Clic droit : ouvrir, afficher dans l'Explorateur, copier le chemin, mettre à la corbeille (avec confirmation).

## Développer
```
npm install
npm start
```

## Construire l'installeur Windows
`bash build-win.sh` → `dist/RareSniffer-Setup-<version>.exe` (installation par utilisateur, sans droits admin, raccourcis Bureau + menu Démarrer, désinstallable depuis Paramètres > Applications).
