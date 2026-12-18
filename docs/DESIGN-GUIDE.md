# Rare Sniffer — Guide de design (à reproduire à l'identique)

> À coller dans une autre session. **N'invente pas de nouveau style** : pas de thème coloré, pas de dégradés de marque, pas de glassmorphism, pas d'ombres colorées, pas de police "tech". Tout est **noir et blanc**, typo **Helvetica grasse**, boutons **en pilule**. Si un choix n'est pas couvert ici, prends l'option la plus sobre en noir/blanc/gris.

## 1. Principes
- Fond **noir pur `#000`**, texte **blanc `#fff`**. Les gris servent uniquement à hiérarchiser.
- Une seule police : Helvetica, en **700 (bold)** pour presque tout. Titres très gros et serrés (letter-spacing négatif).
- Tous les boutons sont des **pilules** (`border-radius: 999px`), hauteur **31 px**.
- Survol = **highlight seulement** : le bouton passe en blanc avec le texte noir. Pas de scale, pas de shake, pas d'effet magnétique.
- Les menus déroulants sont des **cartes blanches** posées sous leur bouton, **sans flou et sans assombrir** le fond. Un clic en dehors les ferme.
- Les animations sont courtes, à ressort, et ne bloquent jamais l'utilisateur.
- L'interface est en anglais.

## 2. Couleurs (hex exacts)
| Rôle | Valeur |
|---|---|
| Fond app | `#000000` |
| Texte principal | `#ffffff` |
| Texte secondaire (méta, sous-titres) | `#8a8a8a` / `#9a9a9a` |
| Texte tertiaire / labels de colonnes | `#777777` |
| Gris titre 2ᵉ ligne (hero) | `#6b6b6b` |
| Fond pilule "ghost" / champ | `#151515` + contour intérieur `#2a2a2a` (1 px) |
| Survol discret (crumb, brand) | `#1a1a1a` |
| Pastille sombre (statut) | `#0d0d0dee` + contour `#262626` |
| Séparateurs | `#222222`, `#3a3a3a` |
| Bloc clair | `#d6d6d6` (fichier `#c8c8c8`, survol `#ffffff`, texte `#0b0b0b`, sous-texte `#5f5f5f`) |
| Bloc sombre | `#262626` (fichier `#333333`, survol `#3d3d3d`, texte `#fff`, sous-texte `#9a9a9a`) |
| Carte popup / menu | `#ffffff`, texte `#000`, gris interne `#f0f0f0` |
| Dossier (icône) | dos `#8e8e8e`, cartes `#f4f4f4`, lignes `#d9d9d9`, façade `rgba(196,196,196,.82)` + flou 9 px |

Il n'y a pas d'autre couleur. Le seul accent est le blanc.

## 3. Typographie
```css
--font: "Helvetica Neue", Helvetica, Arial, sans-serif;   /* Arial = repli Windows */
-webkit-font-smoothing: antialiased;
```
| Élément | Taille / graisse / interlettrage |
|---|---|
| Hero (accueil) | `clamp(42px, 6vw, 96px)`, 700, `line-height .98`, `letter-spacing -.045em`, 2ᵉ ligne en `#6b6b6b` |
| Sous-titre hero | `clamp(15px, 1.5vw, 22px)`, gris `#9a9a9a`, la partie importante en `<b>` blanc |
| Titre de page (ex. "Apps") | 30px, 700, `letter-spacing -.035em`, `line-height 1` |
| Nom de marque (barre) | 15px, 700, `-.02em`, précédé d'un point blanc 9px avec halo `box-shadow: 0 0 12px #fff8` |
| Boutons / pilules | 13px, 700, `-.01em` |
| Texte de liste | 13–13.5px, 700 ; méta en 11.5px, 400, gris |
| Labels de colonnes | 11px, 700, MAJUSCULES, `letter-spacing .06em`, `#777` |
| Chiffres | `font-variant-numeric: tabular-nums` partout où ça bouge |

## 4. Espacements, rayons et marges
- **Barre du haut** : 72 px de haut. Les pilules sont centrées verticalement, donc à mi-chemin entre le haut de la fenêtre et le contenu. Padding gauche 22 px, réserve de 150 px à droite pour les boutons de fenêtre Windows (titleBarOverlay). Espace entre éléments : 8–10 px.
- **Marges de page** : 28 px à gauche et à droite.
- **Rayons** : pilules `999px` ; cartes popup et menus `16px` ; lignes de liste `6px` ; éléments internes des popups `10–11px` ; blocs `4px` (niveau 1) et `3px` (imbriqués).
- **Écarts entre blocs** : 10 px au niveau 1, 6 px entre blocs imbriqués. Les blocs ouverts ont un en-tête de 24 px et un padding de 6 px.

## 5. Boutons en pilule
```css
.pill { border: 0; background: #fff; color: #000; font-weight: 700; padding: 0 14px; height: 31px;
  border-radius: 999px; cursor: pointer; font-size: 13px; letter-spacing: -.01em; white-space: nowrap;
  display: inline-flex; align-items: center; justify-content: center; gap: 7px;
  transition: background .2s, color .2s, transform .25s cubic-bezier(.2,1.5,.4,1); }
.pill:active { transform: scale(.97); }
/* variante la plus utilisée : sombre, devient blanche au survol */
.pill.ghost { background: #151515; color: #fff; box-shadow: inset 0 0 0 1px #2a2a2a; }
.pill.ghost:hover, .pill.ghost.on { background: #fff; color: #000; }
button:disabled { opacity: .35; cursor: default; }

/* bouton rond (précédent / suivant) */
.round { width: 31px; height: 31px; border-radius: 50%; border: 0; background: #151515;
  box-shadow: inset 0 0 0 1px #2a2a2a; color: #fff; font-weight: 700; display: grid; place-items: center; }
.round:hover { background: #fff; color: #000; }

/* sélecteur segmenté (ex. Desktop / Store) */
.seg { display: flex; background: #151515; box-shadow: inset 0 0 0 1px #2a2a2a; border-radius: 999px; padding: 2px; height: 31px; }
.seg button { border: 0; background: none; color: #9a9a9a; font-weight: 700; font-size: 12.5px; padding: 0 12px; border-radius: 999px; }
.seg button:hover { color: #fff; }
.seg button.sel { background: #fff; color: #000; }

/* champ de recherche */
.search { height: 31px; border: 0; outline: 0; border-radius: 999px; background: #151515;
  box-shadow: inset 0 0 0 1px #2a2a2a; padding: 0 14px; font-size: 13px; color: #fff; }
.search:focus { box-shadow: inset 0 0 0 1.5px #fff; }

/* pastille d'état sombre (bas d'écran) : toujours opaque, ne chevauche rien */
.pill-dark { background: #0d0d0dee; box-shadow: inset 0 0 0 1px #262626; border-radius: 999px;
  padding: 0 14px; height: 31px; display: inline-flex; align-items: center; font-size: 12.5px; color: #cfcfcf; }

/* petit bouton info "I" */
.mini { width: 22px; height: 22px; border-radius: 50%; border: 0; background: #1a1a1a; color: #bdbdbd; font-weight: 700; font-size: 11px; }
.mini:hover { background: #fff; color: #000; }
```
Règles :
- Les boutons texte n'ont **pas d'icône**. Les icônes n'apparaissent qu'en fenêtre étroite (≤ 1180 px), où les boutons deviennent des ronds de 34 px avec l'icône seule.
- Le bouton actif ou sélectionné est blanc, les autres sont ghost.
- L'élément « où je suis » (fil d'Ariane) est une pilule blanche. Les étapes précédentes sont en texte gris `#8a8a8a`, sur fond `#1a1a1a` au survol.

## 6. Menus déroulants et popups
```css
.card-pop { position: fixed; z-index: 92; background: #fff; color: #000; border-radius: 16px;
  padding: 10px 10px 12px; font-size: 12.5px; box-shadow: 0 16px 44px #000c, 0 0 0 1px #0000001a;
  display: none; max-height: calc(100vh - 100px); overflow: auto; }
.card-pop.on { display: block; animation: dropIn .22s cubic-bezier(.2,1.5,.4,1); }
@keyframes dropIn { from { opacity: 0; transform: translateY(-6px) scale(.97); } }
/* calque transparent qui ferme au clic extérieur, SANS flou ni assombrissement */
#scrim { position: fixed; inset: 0; z-index: 91; background: transparent; display: none; }
#scrim.on { display: block; }
```
- Le popup se place **juste sous son bouton**, en partant du bord gauche du bouton et en restant dans l'écran. Largeur 270–320 px. Il doit rester compact.
- En-tête : titre 14px bold, à droite un petit bouton `#f0f0f0` qui devient noir au survol.
- Interrupteurs : 32×18 px, pastille de 12 px.
- Menu clic droit : même style, `min-width 230px`, items de 9×12 px de padding, `border-radius 10px`, survol en gris clair.
- Pour une confirmation destructive (vider la corbeille, désinstaller), on affiche une **page plein écran** noire avec un gros titre et deux pilules : Annuler (ghost) et l'action (blanche).

## 7. Blocs (zone principale)
- Grille « squarified treemap » : les blocs clairs `#d6d6d6` sont sur le fond noir, avec 28 px de marge latérale et 10 px entre blocs.
- Dans un bloc, le nom est centré (bold, `clamp` selon la taille du bloc, de 11 à 22 px) avec la taille en gris dessous.
- Un bloc ouvert a un en-tête de 24 px (titre 12.5px bold, taille en 11.5px gris), et ses enfants sont dedans.
- La profondeur **alterne clair et sombre** (clair, puis sombre `#262626`, puis clair…) pour que le contraste soit toujours net.
- Survol : le bloc passe en blanc (ou en `#3d3d3d` s'il est sombre) avec un contour de 1.5 px. Les infos du survol s'affichent dans la pastille fixe en bas à droite, **jamais sous le curseur**.
- Les cellules trop fines ont leur nom écrit à la verticale. Chaque cellule porte son nom.

## 8. Animations et ressorts
Courbes CSS :
```css
--ease:   cubic-bezier(.22, 1, .36, 1);    /* sorties douces */
--spring: cubic-bezier(.2, 1.5, .4, 1);    /* petit rebond (popups, pilules) */
```
Ressorts JS (Euler semi-implicite, sous-pas de 1/120 s) :
```js
const PRESETS = {
  follow: { stiffness: 900, damping: 50 }, // suivi du pointeur, sans dépassement
  settle: { stiffness: 280, damping: 22 }, // relâchement, un petit dépassement
  soft:   { stiffness: 260, damping: 24 }, // panneaux, changements de mise en page
  pop:    { stiffness: 520, damping: 16 }, // rebond d'icône
  fade:   { stiffness: 420, damping: 32 }, // opacité, micro-glissements
};
// géométrie des blocs : amortissement critique (aucun chevauchement)
const GEO      = { stiffness: 230, damping: 2 * Math.sqrt(230) };
const GEO_FAST = { stiffness: 520, damping: 2 * Math.sqrt(520) }; // pendant un chargement
function step(o, k, vk, target, cfg, dt) {
  const n = Math.max(1, Math.ceil(dt / (1/120))), h = dt / n;
  let x = o[k], v = o[vk] || 0;
  for (let i = 0; i < n; i++) { v += (-cfg.stiffness * (x - target) - cfg.damping * v) * h; x += v * h; }
  o[k] = x; o[vk] = v;
}
```
Durées types :
| Transition | Valeur |
|---|---|
| Survol | `background .2s, color .2s` |
| Ouverture d'un popup | `dropIn .22s` à ressort |
| Changement de page | fondu `.4–.5s` avec `--ease`, l'ancienne page disparaît en `.2s` puis `visibility: hidden` (pas de flash) |
| Entrées d'éléments | `rise .9s --ease` (depuis `translateY(24px)` + `blur(6px)`), décalées de 80 ms |
| Lignes de liste | `rowIn .45s` (depuis `translateY(6px)`) |
| Ouverture d'un bloc | les enfants partent de la forme du bloc, grandissent avec lui, puis apparaissent l'un après l'autre (70 ms + 22 ms par enfant, 320 ms max) |

Il faut respecter `prefers-reduced-motion` en coupant les animations.

## 9. Le dossier bicolore (icônes de l'accueil)
Il n'y a que deux tons : un **dossier gris** et des **cartes blanches**, sans aucun noir à l'intérieur. La taille est de 150×112 px.
```html
<div class="fold">
  <svg class="f-back" viewBox="0 0 150 112" preserveAspectRatio="none">
    <path d="M0 12a10 10 0 0 1 10-10h34a10 10 0 0 1 7.6 3.5l4.6 5.3a10 10 0 0 0 7.6 3.5H140a10 10 0 0 1 10 10V102a10 10 0 0 1-10 10H10A10 10 0 0 1 0 102z"/>
  </svg>
  <div class="f-card c1"></div>
  <div class="f-card c2"><i></i><i></i><i></i></div>
  <div class="f-card c3"><i></i><i></i><i></i></div>
  <div class="f-front"></div>
</div>
```
```css
.fold { position: relative; width: 150px; height: 112px; filter: drop-shadow(0 12px 20px #000a); }
.f-back { position: absolute; inset: 0; width: 100%; height: 100%; }
.f-back path { fill: #8e8e8e; }
.f-card { position: absolute; left: 13%; width: 74%; top: 16px; height: 64px; border-radius: 9px;
  background: #f4f4f4; box-shadow: 0 2px 6px #0004; overflow: hidden; transform-origin: 50% 100%;
  transition: transform .6s cubic-bezier(.2,1.5,.4,1); }
.f-card.c2, .f-card.c3 { padding: 11px; display: flex; flex-direction: column; gap: 5px; }
.f-card i { display: block; height: 4px; border-radius: 2px; background: #d9d9d9; }
.f-card i:nth-child(2) { width: 70%; } .f-card i:nth-child(3) { width: 85%; }
.f-card.c1 { transform: translate(-4px, 2px) rotate(-3deg); }
.f-card.c2 { transform: translate(3px, 4px) rotate(2deg); }
.f-card.c3 { transform: translate(0, 8px); }
.f-front { position: absolute; left: 0; right: 0; bottom: 0; height: 68%; border-radius: 12px;
  background: rgba(196,196,196,.82); backdrop-filter: blur(9px);
  box-shadow: inset 0 1px 0 #ffffffb0, inset 0 -1px 0 #0000001a; }
/* survol : les cartes dépassent un peu */
.tile:hover .f-card.c1 { transform: translate(-8px, -6px) rotate(-6deg); }
.tile:hover .f-card.c2 { transform: translate(5px, -8px) rotate(4deg); }
.tile:hover .f-card.c3 { transform: translate(0, -3px); }
/* flottement lent permanent */
.tile .float { animation: float 6s ease-in-out infinite; }
@keyframes float { 0%,100% { translate: 0 0; } 50% { translate: 0 -10px; } }
```
Au clic, les cartes s'ouvrent en éventail. L'animation est jouée **en entier, puis** la page change :
```js
const FAN = { c1: 'translate(-30px,-38px) rotate(-15deg)', c2: 'translate(-4px,-50px) rotate(-3deg)', c3: 'translate(26px,-40px) rotate(11deg)' };
// chaque carte : el.animate([{transform: actuel}, {transform: FAN[c]}], {duration: 340, delay: k*30, easing: 'cubic-bezier(.34,1.45,.5,1)', fill: 'forwards'})
// façade : translateY(3px) en 260 ms ; attendre la fin (await .finished), pause de 30 ms,
// puis le dossier grossit (scale 1.5) et s'efface (opacity 0, blur 5px) pendant ~220 ms
// pendant que le reste de la page se floute (blur 10px, scale .94, opacity 0), puis on change de page.
```
Sous l'icône viennent le nom (22px bold, `-.03em`), une ligne méta (12px `#8a8a8a`) et une barre de 90×4 px (fond `#2a2a2a`, remplissage blanc).

## 10. Page liste (style « Apps »)
C'est une liste compacte et **claire** posée sur le fond noir, dans une colonne centrée.
```css
.page > * { width: 100%; max-width: 980px; margin: 0 auto; }
.head { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 10px; }
.head h1 { font-size: 30px; font-weight: 700; letter-spacing: -.035em; margin: 0; }
.head p { color: #8a8a8a; font-size: 13px; } .head p b { color: #fff; }   /* "132 programs of 307.6 GB size in total" */
.cols, .row { display: grid; grid-template-columns: 20px minmax(0,1fr) 84px 96px 150px; gap: 10px; align-items: center; }
.cols { padding: 0 10px 4px; }
.cols button { border: 0; background: none; color: #777; font-size: 11px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; }
.cols button.sel { color: #fff; } .cols button.sel::after { content: " ↓"; }
.list { display: flex; flex-direction: column; gap: 3px; overflow: auto; }
.row { height: 30px; padding: 0 8px 0 10px; border-radius: 6px; background: #d6d6d6; color: #0b0b0b; transition: background .15s; }
.row:hover { background: #fff; }
.row .name b { font-size: 13px; font-weight: 700; }  .row .name span { font-size: 11.5px; color: #5f5f5f; }
.row .size { font-weight: 700; font-size: 12.5px; text-align: right; }
.row .date { color: #5f5f5f; font-size: 12.5px; text-align: right; }
.row .ico { width: 18px; height: 18px; border-radius: 4px; background: #0b0b0b; color: #fff; font-size: 10px; display: grid; place-items: center; }
.row .ico.img { background: transparent center/contain no-repeat; filter: drop-shadow(0 0 1px rgba(0,0,0,.55)); }
.row .act { display: flex; gap: 6px; justify-content: flex-end; opacity: 0; transition: opacity .15s; }
.row:hover .act { opacity: 1; }
.row .act .pill { height: 22px; font-size: 11.5px; padding: 0 10px; }
.row .act .primary { background: #0b0b0b; color: #fff; }   /* action principale noire sur ligne claire */
```
- Sans icône, on affiche un carré noir avec l'initiale en blanc.
- Pas de barre de taille sous les lignes. Les actions apparaissent au survol.

## 11. Barre du haut (ordre)
`● Nom de l'app` · `I` (info) · `‹ ›` (précédent / suivant) · pilules de contexte (l'actif en blanc) · pastille de progression `100% ▬` · *espace* · outils ghost (`≡ Filter`, …) · retour (`Drives`). En bas à gauche se trouve une pastille sombre d'état, en bas à droite la pastille d'info et l'action secondaire.

## 12. À ne jamais faire
- Couleurs d'accent (bleu, violet, vert…), dégradés de marque, néons.
- Flou ou assombrissement derrière les popups, modales centrées pour un simple menu.
- Effet shake, effet magnétique ou agrandissement au survol.
- Tutoriel, bouton « ? », intro animée au lancement.
- Tooltip qui suit le curseur.
- Icônes à côté des libellés de boutons (sauf en fenêtre étroite).
- Toute police autre que Helvetica / Arial.
