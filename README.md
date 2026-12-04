# Website — original, with managed frames

This is the original **CYBERFICTION** website. The markup (`index.html`), styling (`style.css`), GSAP/Locomotive scroll animation, and all page text are unchanged.

The **only** code change is in `script.js`: the 1,200-line hard-coded list of frame filenames was replaced with one configurable pattern.

## What was changed

Before (`script.js` had 1,200 lines like this):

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
const frameCount = 1200;
```

Now:

```js
const FRAME_SEQUENCE = {
  count: 1200,
  start: 1,
  pad: 4,
  pattern: 'frames/frame{index}.webp'
};

function frameURL(index) {
  const name = String(index + FRAME_SEQUENCE.start).padStart(FRAME_SEQUENCE.pad, '0');
  return FRAME_SEQUENCE.pattern.replace('{index}', name);
}
function files(index) { return frameURL(index); }
const frameCount = FRAME_SEQUENCE.count;
```

Everything else in `script.js` (locomotive scroll, GSAP timeline, canvas rendering, pinned sections) is identical to the original.

## Frames

- Location: `frames/`
- Names: `frame0001.webp` … `frame1200.webp` (1,200 verified files)
- The script now points to `frames/frame{index}.webp` because it runs from the site root. Previously it ran from inside `frames/` and used `./frame{index}.webp`.

### If the frame names change again

Edit only `FRAME_SEQUENCE` at the top of `script.js`:

```js
const FRAME_SEQUENCE = {
  count: 1200,        // how many frames exist
  start: 1,           // first number on disk
  pad: 4,             // 0001 = 4 digits
  pattern: 'frames/frame{index}.webp'   // path + name template
};
```

Examples:

| Files on disk | Config |
| --- | --- |
| `frames/frame0001.webp` … `frame1200.webp` | current |
| `frames/portrait_0001.webp` … `portrait_0120.webp` | `count: 120, pattern: 'frames/portrait_{index}.webp'` |
| `frames/shot1.webp` … `frames/shot300.webp` | `count: 300, start: 1, pad: 1, pattern: 'frames/shot{index}.webp'` |

## Other files kept from the original package

`viewer.html` / `viewer.js` / `viewer.css` / `sequence-config.js` — the frame inspector.  
`manifest.json`, `README-sequence.md`, `README-viewer.md` — package docs and provenance.  
`source-template/` — untouched copy of the original three website files.

## Run locally

```sh
python3 -m http.server 8080
```

Open `http://localhost:8080/`. The site loads GSAP and Locomotive Scroll from CDNs, so an internet connection is needed (the original behaviour).
