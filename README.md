# Shujal Portfolio

A self-contained, dependency-free portfolio with a **scroll-driven portrait made from 1,200 real WebP frames** (`frame0001.webp` → `frame1200.webp`).

Open **`index.html`** in a browser. No build step, no internet connection, and no npm install are required.

---

## Folder structure

```
shujal-portfolio/
│   ├── index.html            ← main portfolio page (open this)
├── style.css             ← portfolio styles
├── portfolio.js          ← scroll engine + frame loader + nav/reveal logic
├── frames/               ← 1,200 WebP frames (frame0001 … frame1200)
├── viewer.html           ← original frame-by-frame inspector (scan / scrub / play)
├── viewer.css
├── viewer.js
├── sequence-config.js    ← config for viewer.html
├── manifest.json         ← full provenance manifest (hashes, timeline, dimensions)
├── README.md             ← this overview (shown on GitHub)
├── README-sequence.md    ← original package README
├── README-viewer.md      ← original viewer documentation
└── source-template/      ← the original CYBERFICTION template, kept for reference
    ├── index.html
    ├── script.js
    └── style.css
```

> The original template files were previously sitting **inside** the `frames/` folder. They are now preserved in `source-template/` so `frames/` contains images only.

---

## The frame-naming fix

The original `source-template/script.js` contained a **1,200-line hardcoded list** of file names:

```js
function files(index) {
  var data = `
     ./frame0001.webp
     ./frame0002.webp
     ...
     ./frame1200.webp
  `;
  return data.trim().split(/\s+/)[index];
}
```

That breaks whenever frames are renamed, renumbered, or added/removed. The new `portfolio.js` builds each path from **one config object**:

```js
const SEQUENCE = {
  frameCount: 1200,                 // how many frames
  startFrame: 1,                    // first number on disk
  pad: 4,                           // frame0001 → 4 digits
  pattern: 'frames/frame{index}.webp',
  durationSeconds: 10,
  fps: 120,
  scrollScreens: 6.4
};
```

`frameURL(index)` replaces `{index}` with the zero-padded number. So:

| Item | Old template | This portfolio |
| --- | --- | --- |
| Frame list | 1,200 lines hardcoded | 1 line pattern |
| Rename frames | rewrite whole file | change `pattern` |
| Change frame count | rewrite whole file | change `frameCount` |
| Missing frames | silent blank | loader error names the file |
| Memory | all 1,200 images loaded at once | bounded cache + prefetch window |

### If your frame names change again

Only edit the config at the top of `portfolio.js`:

```js
// Example: frames/portrait_0001.webp … portrait_0090.webp
const SEQUENCE = {
  frameCount: 90,
  startFrame: 1,
  pad: 4,
  pattern: 'frames/portrait_{index}.webp',
  ...
};
```

For `viewer.html`, update `framePattern` in `sequence-config.js` the same way
(for example `"frames/portrait_{index:04}.webp"`).

---

## How the scroll sequence works

- The hero section is `640vh` tall; a sticky viewport stays on screen while you scroll.
- Scroll progress is converted into a frame index across all 1,200 frames.
- Easing uses elapsed time (`requestAnimationFrame`), so it is smooth and frame-rate independent. `prefers-reduced-motion` disables easing.
- Frames are decoded with a **bounded LRU cache** and a **prefetch window** (18 ahead, 6 behind, 4 concurrent decodes). Obsolete results are discarded so fast scrolling doesn't flood the browser.
- `ImageBitmap` is used when available and released on eviction; otherwise it falls back to `<img>`.
- The loader hides as soon as frame 0001 is drawn. If that frame cannot be read, it tells you the exact path to check.
- The HUD shows the current frame number and scroll progress.

---

## Customise the portfolio

Everything is plain HTML/CSS/JS:

- **Text, projects, links** → edit `index.html`.
  - Replace the four placeholder project cards in the `#work` section.
  - Update `hello@shujal.dev` and the social URLs in `#contact`.
- **Colours, spacing, type** → the variables at the top of `style.css` (`--bg`, `--ink`, `--accent`, `--pad`, …).
- **Frame sequence speed** → `scrollScreens` in `portfolio.js` (higher = slower scrub) and `SEQUENCE.durationSeconds` / `fps` (metadata used by `viewer.html`).
- **Starting frame / reverse direction** → change `startFrame`, or invert the scroll mapping in `tick()`.

---

## Run it

Double-click `index.html` — `file://` works because every asset is local.

If your browser restricts local files, serve the folder:

```sh
cd shujal-portfolio
python3 -m http.server 8080
# open http://localhost:8080/
```

`viewer.html` is the original inspector: scroll, drag the frame slider, step with arrow keys, or press Play. It also works from `file://`.

---

## Notes

- 1,200 frames at 1280×721 with alpha, ~88 MB total.
- 120 fps is the **asset sampling rate**, not a guarantee of 120 visible updates per second — that depends on your display and device.
- The portrait sequence is a real image sequence. Nothing is generated or interpolated while you scroll.
- `source-template/` uses CDN links and is kept only as reference; the main portfolio does not use it.
