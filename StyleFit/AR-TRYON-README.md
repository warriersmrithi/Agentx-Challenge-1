# StyleFit AR Try-On: how it works and how to test it

## Run the site locally

Webcam access only works on a secure page: `http://localhost` or `https://`.
Opening `ar.html` by double-clicking it (`file://`) is blocked or unreliable in most browsers.

From the project folder, start any static server:

```bash
# Python 3 (already installed on most Macs / Linux)
python3 -m http.server 8000
# or Node.js
npx serve .
```

Then open <http://localhost:8000/ar.html> in Chrome, Edge, Firefox or Safari.

The page needs internet access the first time so it can download the free MediaPipe
library (~10 MB, from cdn.jsdelivr.net, falling back to unpkg.com) and the pose model
(~6 MB, from storage.googleapis.com). The browser caches both afterwards.
Product images still come from images.unsplash.com, as before.

## Test checklist

1. Open `dashboard.html`, click **Try In AR** on any item (or use **Try This Item In AR Studio** on a product page).
   The AR page opens with that product selected and shows its cut-out.
2. Click **Start Camera** and allow camera access. The live, mirrored feed appears in the viewer.
3. Stand about 1.5–2 m (5–6 ft) back so your shoulders and hips are visible.
   The pill at the top changes from *Detecting body...* to *Body detected*, and the garment snaps to your shoulders and hips.
   Move left/right, closer/further, and tilt your shoulders: the garment follows.
4. Pick another item in **Switch Wardrobe Piece**. It replaces the overlay without restarting the camera.
   Dresses, tops and outerwear anchor to the shoulders; skirts and trousers anchor to the hips.
5. Click the round shutter button (or **Capture Try-On Photo**). The preview shows the captured frame with the garment.
   **Download Photo** saves it, **Retake** returns to the live view.
6. Try **Mirror** (circular arrow), **Zoom** (1x / 1.25x / 1.5x), the size buttons, the four sliders,
   **Compare Before & After** and **Reset Garment Alignment**.
7. Click the square **Stop** button (or **Stop Camera**). The camera light on your device turns off.
8. Error handling: block camera access in the address bar and press **Retry Camera** to see the permission message;
   disconnect the webcam to see *No camera found*.
9. **Upload Photo Fitting** runs the same body detection on a photo you upload (or a sample photo).

## How the try-on is built

- `ar-tryon.js` (new, loaded only by `ar.html`) contains the whole AR studio. `script.js` keeps the product
  catalog and the rest of the site.
- **Camera**: `navigator.mediaDevices.getUserMedia` with a front-camera 1280×720 request, falling back to any camera.
  Only one stream is ever open; it is stopped by the Stop button, when switching to photo mode, and when leaving the page.
- **Body tracking**: MediaPipe Pose Landmarker (lite model, free, runs entirely in the browser; GPU with CPU fallback).
  Shoulders, hips and knees are read from every new video frame and smoothed. If the hips are out of view
  (typical at a desk), they are estimated from the shoulders and the status says so.
  If landmarks drop out briefly the last position is held for 0.7 s, then the garment is hidden and the status
  shows *No body detected*.
- **Garment cut-out**: the catalog images are photos of models wearing the clothes, not transparent garment files.
  When a product is selected, the same pose model runs on the product photo to find the model's body and a person
  mask. The page keeps only the garment band (for example shoulders to mid-calf for a midi dress), removes the head,
  the background, and bare arms/legs whose colour matches the model's skin. Plain-background product shots are
  keyed out from the image border instead. Photos with busy backgrounds and no detectable model are shown as a
  soft-edged photo, and a message says so.
- **Alignment**: the garment's shoulder (or hip) points and its hip (or knee) point are mapped onto yours with an
  affine transform, so position, scale and rotation follow you. The area above your shoulders is clipped so the
  garment never covers your face.
- **Capture**: everything is drawn on one canvas, so the captured photo is exactly the composited preview.

## Using clean garment images (recommended)

For the best result, give a product a transparent PNG of just the garment (front view, shoulders at the top):

```js
// script.js, inside the product entry
arImage: 'assets/ar/olive-silk-midi.png',
```

When `arImage` is present it is used as-is instead of the automatic cut-out.

## Hosting the library yourself (optional, for offline demos)

Download `@mediapipe/tasks-vision@0.10.21` (the `vision_bundle.mjs` file and the `wasm/` folder) and
`pose_landmarker_lite.task`, then add this before `ar-tryon.js` in `ar.html`:

```html
<script>
  window.STYLEFIT_AR_CONFIG = { mediapipeBase: 'vendor/tasks-vision', poseModel: 'vendor/pose_landmarker_lite.task' };
</script>
```

If the library cannot load at all, the camera still works and the garment is placed in a default position that you
can align with the sliders; the status pill says *Body tracking unavailable*.

## Limitations

- This is a 2D, pose-aligned overlay, not photorealistic AI try-on. There is no cloth simulation: the garment does not
  wrap around your body, bend at the elbows, or change with body shape, and turning sideways only narrows it.
- Cut-out quality depends on the product photo. Hair over the shoulders, a seated or twisted pose, a garment the same
  colour as the model's skin, or a busy background will leave artefacts. Transparent `arImage` files avoid this.
- The size buttons and sliders only scale and shift the image; they are not a fit measurement.
- Works best with one person in frame, good lighting and the full torso visible.
