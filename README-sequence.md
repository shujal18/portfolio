# My Character — 120 fps image sequence

This complete Web package contains all **1,200 transparent WebP frames at 1280×721** and the local scroll/playback viewer. Extract the single ZIP, then open `My-Character-120fps-Web/index.html`.

The WebP images are smaller, lossy viewing copies, encoded at quality 90 with method 4 while retaining alpha exactly at their exported dimensions. The separate PNG packages contain the full-resolution images.

## What the 1,200 samples contain

- **300 original character anchors**, located at outputs 1, 5, 9, …, 1197.
- **897 new optical-flow in-betweens**: 25%, 50%, and 75% within each of 299 original gaps.
- **3 explicit end holds**, outputs 1198–1200, completing a 10-second timeline sampled at 120 frames per second. The PNG holds are byte-identical copies of frame 1197.

The additional samples interpolate the existing approved character. They are not 900 newly generated independent portraits. The sequence stops at the final pose; it does not synthesize a transition back to the first pose.

The original 300 PNG files were never changed. Their slightly varying native dimensions were centered on a transparent 1672×942 canvas without rescaling. All 300 full-resolution PNG anchors were verified pixel for pixel against that padded source. This exact-pixel claim applies to the PNG variant; the WebP variant is resized and lossy.

## Use the viewer

Keep `index.html`, `viewer.css`, `viewer.js`, `sequence-config.js`, and the `frames` directory together. Scroll, drag the frame slider, or press Play. Reset returns to the start. Space toggles playback; arrow keys step frames when a form control is not focused. Light, dark, and checker backgrounds help inspect transparency.

The viewer works directly from local files and requires no internet connection or build step. If a browser restricts local files, run `python -m http.server 8080` from this folder, then open `http://localhost:8080/`.

The browser uses a bounded image cache, timestamp-based playback and scroll easing. **120 fps describes the asset sampling rate, not guaranteed device performance.** Display refresh rate, decoding speed, browser scheduling, and storage/network performance limit visible updates. A 60 Hz display cannot show 120 distinct updates each second. Playback can skip samples to maintain time; the frame readout identifies the image actually displayed. Reduced-motion settings disable scroll easing.

## Method and practical limits

The sequence uses OpenCV DIS dense optical flow in both directions, inverse warping, forward/backward consistency confidence, and premultiplied RGBA composition. The same motion maps move color and alpha. The cropped shirt's bottom row is extended only while sampling intermediate warps, preventing an artificial transparent cut at the crop boundary; original anchor pixels remain intact.

Minor local warping or softness can remain around hair, ears, cloth folds, and newly revealed surfaces. The original independently generated portraits also contain some temporal variation. Interpolation can soften their transitions but cannot recover a consistent 3D rig or eliminate every source change. This is a transparent image sequence, not a reconstructed or rigged 3D model.

## Integrity and provenance

`manifest.json` lists every packaged frame's dimensions, byte count, file SHA256, decoded-pixel SHA256, alpha statistics, timeline position, and source relationship. It also records the original 300 source hashes, padding offsets, and interpolation interval metadata. All 1,200 PNGs and all 1,200 WebPs were decoded before packaging. Every full-resolution anchor matched its padded source; all 897 in-betweens had distinct pixel content and differed from the original anchors. The exporter verified exact alpha against each resized PNG, and packaging checked each WebP against the export report's hash. ZIP entries were checked for CRC integrity and against their expected SHA256 values.

Original source filenames in the provenance catalog identify the separately supplied 300-image set. They are not missing asset paths required by this viewer.

## Pipeline source

The PNG package's first part includes `pipeline/interpolate.py`, `pipeline/export_web.py`, `pipeline/refine_neck.py`, `pipeline/requirements.txt`, and `pipeline/package.py`. The localized neck/collar refinement for outputs 0742–0744 is recorded in the manifest and applied by the production pipeline. Reproduction requires Python, the listed dependencies, and the original 300 PNG files named `male0001.png` through `male0300.png`. Install dependencies with `python -m pip install -r pipeline/requirements.txt`, then run:

```sh
python pipeline/interpolate.py --source /path/to/original-frames --output /path/to/new-output --full
python pipeline/export_web.py --root /path/to/new-output
```

`package.py` verifies and packages completed PNG/WebP assets. It does not create missing frames or perform WebP conversion. Its `--ready` flag must be supplied only after those assets, the completed interpolation report, and a ready PNG viewer configuration exist. Node.js is needed by that packaging script only to validate the local JavaScript configuration; it is not required to view the finished package.
