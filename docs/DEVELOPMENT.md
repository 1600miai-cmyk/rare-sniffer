# Rare Sniffer

Analyseur d'espace disque local en treemap, inspiré du principe de SpaceSniffer, avec une interface noir et blanc.

## Fonctions
- Accueil avec les lecteurs (espace libre / total), ou un dossier glissé dans la fenêtre.
- Scan rapide en parallèle dans un processus séparé, par le programme Go de `native/` (en JavaScript s'il manque). La carte se remplit en direct pendant le scan.
- Treemap imbriquée (algorithme « squarified ») dessinée en Canvas, avec animations : apparition des blocs, zoom façon caméra, survol.
- Navigation : clic pour entrer, molette pour zoomer / dézoomer, Retour arrière ou Échap pour remonter, fil d'Ariane cliquable.
- Filtre : `*.mp4`, `>100mo`, `size > 2 go`, `age > 1 an`, `modif < 30 j`, exclusion avec `!*.tmp`. Combiner avec `;`.
- Clic droit : ouvrir, afficher dans l'Explorateur, copier le chemin, mettre à la corbeille (avec confirmation).
- Si Windows refuse la corbeille (dossier trop gros, par exemple), l'app propose une suppression définitive, avec une seconde confirmation séparée. Jamais automatique.
- Les éléments trop petits pour afficher leur nom sont regroupés dans une case « + N small items ». Un clic l'ouvre, page par page.

## Développer
```
npm install
npm start
npm test
```

## Construire l'installeur Windows
`npm run dist:fast` sous Windows (NSIS, et Go si `native/` a changé), ou `bash build-win.sh` sous Linux → `dist/RareSniffer-Setup-<version>.exe` (installation par utilisateur, sans droits admin, raccourcis Bureau + menu Démarrer, désinstallable depuis Paramètres > Applications).
