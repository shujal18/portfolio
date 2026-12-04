# Scroll portrait viewer

This package contains a responsive canvas viewer for the completed 1,200-frame portrait sequence. The images were prepared with motion interpolation: 300 source anchors, 897 in-between images, and three final-frame holds, covering 10 seconds at 120 samples per second. The smaller WebP package is intended for scrolling; the PNG archives preserve the full-resolution images.

The supplied `sequence-config.js` is ready to use. The viewer reads the packaged images and draws them in response to scrolling or playback. Some original pose variation, interpolation softness, and fine edge fringes remain.

## Open the viewer

Extract the complete package, then open `index.html` in a current browser. All JavaScript, CSS, configuration, and frame paths are local. Opening the page through `file://` works; no installation, fetch access to a JSON file, or network connection is required.

For local HTTP serving, run the following in this directory and open `http://localhost:8080/`:

```sh
python -m http.server 8080
```

Scroll through the sticky portrait section, scrub the slider, or press Play. Playback stops at the final image, because the first and final poses may differ. Replay explicitly starts from the beginning. Reset returns both the sequence and page to the beginning. Space toggles playback; left and right arrow keys step frames when a form control is not focused.

## Configure an actual sequence

`sequence-config.js` assigns an ordinary object to `window.PORTRAIT_SEQUENCE`. It loads before `viewer.js`, including when the page is opened directly from disk. A separate JSON provenance manifest can accompany the package, but is not required by this viewer.

```js
window.PORTRAIT_SEQUENCE = {
  schemaVersion: 1,
  status: 'ready',                 // Only after the listed files actually exist.
  title: 'Shujal in motion',
  frameCount: 1200,
  startFrame: 1,
  framePattern: 'frames/frame{index:04}.png',
  durationSeconds: 10,
  fps: 120,
  scrollScreens: 7,
  easingMs: 95,
  cacheFrames: 18,
  cacheMiB: 96,
  loadConcurrency: 3,
  prefetchAhead: 12,
  provenance: '300 source anchors, 897 motion-interpolated images, 3 final holds.'
};
```

`framePattern` must be a relative local PNG, WebP, JPEG, or AVIF path with one `{index}` or `{index:04}` token. Leading absolute paths, remote URLs, and parent-directory traversal are rejected. The WebP package already uses `frames/frame{index:04}.webp`; the combined PNG package uses `frames/frame{index:04}.png`.

`frameCount`, `startFrame`, `durationSeconds`, and `fps` should describe the actual packaged sequence. The last sample is displayed at the end of the configured duration; all time and scroll positions are normalized across the available index range. `fps` describes sequence sampling, not a measured display rate.

## Performance and motion behavior

- Canvas drawing uses `requestAnimationFrame`. Scroll easing uses elapsed timestamps and an exponential time constant, so it does not depend on counting animation callbacks. Reduced-motion preferences disable the easing.
- Playback uses elapsed wall time over `durationSeconds`, rather than one frame per callback. It can skip image samples when the display refresh rate or loading speed cannot keep up. The rendered frame number always identifies the image actually on the canvas; a separate loading indicator identifies the requested frame.
- A 120-sample-per-second sequence cannot force a 60 Hz display to show 120 separate updates. Browser scheduling, device speed, compressed-image decoding, and delivery bandwidth also limit visible smoothness. This viewer cannot remove instability already present in the source sequence.
- The image cache is limited by both frame count and estimated decoded RGBA bytes. Defaults are 18 cached frames, 96 MiB, and three simultaneous loads/decodes. At native portrait resolution the byte budget may reduce the effective cached count below 18. Browser-internal networking and decoding memory are outside JavaScript’s direct control.
- A changed scroll target replaces the queued prefetch window. In-flight loads are allowed to finish, capped at the configured concurrency; obsolete results are discarded. ImageBitmap resources are explicitly closed when evicted. Browsers without usable ImageBitmap support fall back to ordinary image elements.
- Canvas backing resolution is capped at 2× device pixel ratio. Each image is drawn with proportional containment; no crop, resampling artifact files, blend, interpolation, or raster edit is written to disk.
- Playback pauses when the document is hidden, and never wraps automatically from the last pose to the first.

## Errors

Pending configuration makes no frame requests. Missing or corrupt frames produce an inline error naming the requested file, while preserving any previously rendered frame. Retry repeats the requested load. Scrubbing or scrolling to another valid frame clears the previous error. Bad configuration is reported before any image request. Image size checks reject frames that cannot fit within half the configured decoded cache budget, so the current and incoming frame can coexist safely.

## Source files

- `index.html` — accessible page and controls.
- `viewer.css` — responsive sticky layout and background options.
- `viewer.js` — configuration validation, timestamp-based playback/easing, canvas drawing, bounded decoding/cache, and errors.
- `sequence-config.js` — ready local JavaScript manifest for the packaged assets.

In the PNG set, the original 300 images occupy every fourth position from frame0001 through frame1197, centered on a common transparent canvas without stretching. The original 300-image archive remains unchanged.
