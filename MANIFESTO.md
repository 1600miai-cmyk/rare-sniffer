# Rare Sniffer — Manifesto

> **À lire en premier.** Ce document est le médiateur entre 1600miai-cmyk (le créateur) et toute nouvelle session Claude Code qui ouvre ce repo. Il dit **ce qu'est l'app, pourquoi elle ressemble à ça, ce qui a déjà été essayé et refusé, et comment travailler avec 1600miai-cmyk**. Lis-le en entier avant de toucher au code, puis lis [`docs/DESIGN-GUIDE.md`](docs/DESIGN-GUIDE.md) pour les valeurs exactes (hex, tailles, CSS).
>
> Ordre de priorité en cas de doute : **ce que 1600miai-cmyk dit maintenant > ce manifesto > le guide de design > le code existant > tes propres goûts.**

---

## 1. Ce qu'est Rare Sniffer

Un analyseur d'espace disque **local**, pour Windows, livré avec un vrai installeur. On ouvre l'app, on voit ses lecteurs, on clique sur un lecteur, et le disque entier apparaît en **grands blocs** proportionnels à leur taille. On clique dans un bloc pour révéler ce qu'il contient, sans jamais perdre la vue d'ensemble.

- **Comportement de référence :** SpaceSniffer (blocs, ouverture sur place, navigation précédent/suivant).
- **Référence de code :** WinDirStat (tailles lues depuis le listing des dossiers, sans appel par fichier).
- **Ce qu'on fait mieux qu'eux :** la vitesse (scan natif parallèle, C: de 1,5 M fichiers en ~5 s) et surtout **le design** : noir et blanc, calme, typographique, sans bruit.
- L'app fait aussi : filtre par type / extension, « Never used files », corbeille, et un **désinstalleur intégré** (dossier « Apps »).
- Elle fait partie d'une petite famille d'apps de 1600miai-cmyk (« Very Rare … » : Very Rare Grabber, Rare Cutter). Elles partagent toutes cette direction artistique.

**Interface en anglais.** 1600miai-cmyk parle français dans les échanges, mais tout texte visible dans l'app est en anglais.

---

## 2. La ligne directrice, en une phrase

> **Un objet noir, des blocs clairs, une seule police grasse, et rien qui bouge sans raison.**

Tout le reste découle de ça. Quand un choix n'est pas couvert ici, prends l'option **la plus sobre, la plus noir et blanc, la plus silencieuse.**

---

## 3. Direction artistique

### 3.1 L'esthétique
- **Fond noir pur `#000`, texte blanc `#fff`.** Les gris ne servent qu'à hiérarchiser. **Aucune couleur d'accent.** Le seul accent, c'est le blanc.
- **Une seule police : Helvetica** (Arial en repli sous Windows), en **gras 700** presque partout. Titres énormes, serrés, interlettrage négatif. Chiffres en `tabular-nums`.
- **Tout bouton est une pilule** (hauteur 31 px, rayon 999 px). Le bouton actif est blanc, les autres sont « ghost » sombres.
- **Les blocs sont gris clair `#d6d6d6` sur noir**, avec de l'air autour : 28 px de marge latérale, 10 px entre blocs de premier niveau, 6 px entre blocs imbriqués, petits rayons (4 / 3 px).
- **Les niveaux alternent clair et sombre** (`#d6d6d6` puis `#262626` puis clair…) pour que le contraste reste toujours net.
- **Les icônes de l'accueil sont des dossiers façon Apple, bicolores** : dossier gris, cartes blanches, rien de noir à l'intérieur. Le dossier « Apps » est gris comme les lecteurs.
- **Ambiance :** un objet premium, presque éditorial. Plus proche d'une affiche suisse ou d'un produit Apple que d'un utilitaire Windows.

### 3.2 Le mouvement
- Animations **courtes, à ressort, jamais bloquantes**. Elles expliquent ce qui se passe (un bloc qui s'ouvre, des cartes qui sortent d'un dossier), elles ne décorent pas.
- Ressorts physiques (voir `src/motion.js` et la section 8 du guide). Géométrie des blocs en amortissement critique : rien ne se chevauche, rien ne rebondit dans le voisin.
- Au clic sur un dossier de l'accueil, les cartes s'ouvrent en éventail (inspiration « vellum »), **l'animation est jouée en entier, puis** la page change. L'accueil ne doit jamais « flasher » pendant le changement.
- Ouverture d'un bloc : les enfants naissent de la forme du bloc, grandissent avec lui, puis apparaissent l'un après l'autre.
- `prefers-reduced-motion` est toujours respecté.

### 3.3 Le survol et l'information
- **Survol = highlight seulement.** Le bouton devient blanc / le bloc devient blanc. Pas de scale, pas de shake, pas d'effet magnétique.
- **Jamais de tooltip qui suit le curseur.** L'info de survol vit dans une **pastille fixe en bas à droite**, opaque, qui ne chevauche jamais la pastille d'état.
- **Chaque cellule porte son nom.** Les cellules trop fines écrivent leur nom à la verticale.

### 3.4 Les menus
- Les menus sont de **petites cartes blanches qui tombent sous leur bouton.** Pas de flou, pas d'assombrissement du fond. Un clic dehors les ferme.
- Seules les actions destructives (vider la corbeille, désinstaller) ont droit à une **page plein écran** noire : gros titre + deux pilules (Cancel en ghost, l'action en blanc).

---

## 4. Le comportement (comment l'app se manipule)

| Geste | Effet |
|---|---|
| Clic sur un lecteur (accueil) | Animation dossier, puis la page des blocs, puis le scan démarre |
| Re-clic sur le même lecteur | **Pas de rescan** (le dernier lecteur scanné reste en cache) |
| Clic simple sur un bloc | Le bloc **s'ouvre sur place**, d'un seul niveau, les autres blocs restent visibles. Re-clic = refermer. **Jamais de plein écran au clic simple.** |
| Clic sur un tout petit dossier | Il est agrandi dans son bloc de premier niveau (« focus », titre `A › … › B`), clic sur l'en-tête pour fermer |
| Double-clic | Zoom |
| Boutons ‹ › (à gauche des pilules de lecteur) | Historique façon SpaceSniffer. L'historique se vide quand on revient au point zéro |
| Backspace / + / − | Retour / plus de niveaux / moins de niveaux |
| « + N small items » | Montre tous les petits éléments à l'intérieur de la cellule parente |
| Clic sur le nom de l'app | Retour aux lecteurs (ferme tout silencieusement) |
| Clic droit | Ouvrir, afficher dans l'Explorateur, copier le chemin, corbeille, et « Uninstall » sur un dossier d'app |

Barre du haut (72 px, pilules centrées verticalement), dans cet ordre :
`● Rare Sniffer` · `I` · `‹ ›` · pilules de lecteur (C:, E: dans un ordre fixe, l'actif en blanc) · `100% ▬` · pause · *espace* · `Filter` · `Never used files` · niveaux · `Rescan` · `Drives`.

---

## 5. Ce que 1600miai-cmyk a déjà refusé (ne pas le refaire)

Chaque ligne ci-dessous a été essayée dans une version précédente et **rejetée par 1600miai-cmyk**. Ne la réintroduis pas, même « en mieux ».

- **Un « bureau » avec des fenêtres / dossiers** après le clic sur un lecteur (v2.0). → Uniquement des blocs pleine page.
- **Une intro animée au lancement** (pourcentage libre avec compteur, v2.2). → L'app s'ouvre directement sur l'accueil.
- **Regrouper les petites cellules dans un gros bloc « + N small items »** (v2.3). → On garde les blocs, les cellules fines ont un label vertical.
- **Tutoriel, bouton « ? »**, aide intrusive.
- **Effet shake au survol, effet magnétique, agrandissement au survol.**
- **Popups centrées avec flou / fond assombri** pour un simple menu.
- **Bouton retour à l'intérieur des cellules.** → Navigation par ‹ › dans la barre.
- **Ouverture automatique en cascade** des sous-dossiers dans un bloc ouvert. → Seul le bloc cliqué s'ouvre, d'un niveau.
- **Dossier « Apps » noir.** → Gris comme les autres.
- **Noir à l'intérieur des icônes de dossier.** → Deux tons seulement.
- **Barres de taille** sous les lignes de la liste des apps.
- **Icônes à côté des libellés** des boutons (sauf fenêtre étroite ≤ 1180 px, où les boutons deviennent des ronds icône seule).
- **Toute couleur d'accent**, dégradé de marque, néon, glassmorphism décoratif, police « tech ».

---

## 6. Architecture (où est quoi)

```
src/main.js       Processus principal Electron : fenêtre, IPC, corbeille, désinstallation, mises à jour (GitHub releases)
src/preload.js    Pont IPC exposé au rendu (window.sniff)
src/scanner.js    utilityProcess : lance le helper natif rsscan, repli en JS, construit l'arbre
src/app.js        Interface : accueil, barre, filtres, Never used, corbeille, page Apps, mises à jour
src/treemap.js    Classe TreeMap : squarified, ressorts, ouverture sur place, focus, dessin Canvas
src/motion.js     Ressorts physiques (follow / settle / soft / pop / fade), reduced-motion
src/style.css     Tout le style (variables --font, --ease, --spring, --bar)
src/index.html    Structure de la page
native/           Helper Go rsscan (walker parallèle façon WinDirStat, apps Windows, corbeille)
installer/        Script NSIS de l'installeur
build-win.sh      Build de l'installeur Windows depuis Linux, sans Wine
tools/seticon.mjs Pose l'icône et la version sur l'exe
test/shot.js      Captures d'écran de dev (sous xvfb-run)
docs/DESIGN-GUIDE.md  Valeurs exactes du design, à reproduire à l'identique
.github/workflows/release.yml  Build + publication d'une release GitHub
```

Stack : Electron 45, Canvas 2D pour les blocs, Go pour le scan natif, NSIS pour l'installeur. Pas de framework front, pas de bundler : du JS natif lisible.

---

## 7. Comment travailler avec 1600miai-cmyk

- **1600miai-cmyk pense en images.** Il envoie des maquettes, des captures, des vidéos. Il veut du **pixel-perfect** par rapport à ses maquettes. Montre-lui des captures (`test/shot.js`) avant de livrer.
- **1600miai-cmyk itère par petites touches.** Chaque version = une liste de retours précis. Applique exactement ce qui est demandé, ne rajoute pas de fonctionnalité qu'il n'a pas demandée.
- **Ne construis pas l'installeur avant qu'il le dise** (« lance », « vasy »). S'il dit « ne build pas encore », code mais ne livre pas.
- **Ne publie jamais de release sans demande explicite.** Pousser sur `main` est OK. La release part uniquement quand on pousse la branche `release` (`git push origin main:release`), et seulement quand 1600miai-cmyk le demande.
- Version dans `package.json` → tag `vX.Y.Z` → asset `RareSniffer-Setup-X.Y.Z.exe`. Le bouton « Check for updates » de l'app lit ces releases.
- Réponds-lui en français, simplement. L'app, elle, reste en anglais.

### Idées en attente (ne pas commencer sans son feu vert)
1. Un « fast cleaner ».
2. Après suppression d'un dossier ou d'une app, la cellule se met à jour en direct, sans rescan.
3. Détecter les apps absentes de la liste Apps (ex. jeux sans entrée de registre) et leur taille.
4. Une fonction « Open the Recycle Bin ».
5. Compteur d'utilisateurs actifs et mentions de Very Rare Grabber.

---

## 8. Checklist avant de livrer

- [ ] Uniquement noir, blanc et les gris du guide. Aucune nouvelle couleur.
- [ ] Helvetica / Arial, gras. Aucune autre police.
- [ ] Boutons en pilule, survol = highlight seulement.
- [ ] Aucune info sous le curseur, tout dans la pastille en bas à droite.
- [ ] Chaque cellule a son nom.
- [ ] Aucun élément de la section 5 réintroduit.
- [ ] Animations courtes, non bloquantes, reduced-motion respecté.
- [ ] Texte de l'interface en anglais.
- [ ] Captures d'écran vérifiées contre la maquette de 1600miai-cmyk.
- [ ] Pas de build ni de release sans son accord.
