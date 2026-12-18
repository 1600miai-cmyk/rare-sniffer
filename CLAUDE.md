# CLAUDE.md

Before any change, read these two files in this order:

1. [`MANIFESTO.md`](MANIFESTO.md): what Rare Sniffer is, its art direction, the behaviour, everything 1600miai-cmyk has already rejected, and how to work with him.
2. [`docs/DESIGN-GUIDE.md`](docs/DESIGN-GUIDE.md): exact colours, sizes, CSS and animation values to reproduce.

Hard rules:
- Black and white only, Helvetica bold, pill buttons. No accent colours, no new fonts.
- App UI text is English. Talk to 1600miai-cmyk in French.
- Don't build the installer until 1600miai-cmyk says so ("lance", "vasy").
- Never publish a release (push to the `release` branch) unless 1600miai-cmyk explicitly asks.

Dev: `npm install && npm start`. Windows installer: `bash build-win.sh`.
