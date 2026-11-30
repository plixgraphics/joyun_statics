# Ad Multiplier Studio

A local web application that samples a product video in the browser, extracts reusable model/product/prop identity from selected frames, removes source-video captions and UI, and recomposes those elements into five image or looping-GIF ad directions while preserving packaging, labels and brand cues.

## Run

PowerShell:

```powershell
$env:GEMINI_API_KEY = "your-new-key"
$env:GEMINI_ANALYSIS_MODEL = "gemini-3.8-flash"
npm start
```

Open `http://127.0.0.1:4173`.

The API key is read only by the local Node server. It is never sent to the browser or saved in this repository. Real recomposition is intentionally locked when no key is configured; the app no longer falls back to displaying video screenshots as finished creatives.

If a key has ever been pasted into chat or another shared surface, revoke it in Google AI Studio and use a newly created replacement here.

Optional model overrides:

```powershell
$env:GEMINI_ANALYSIS_MODEL = "gemini-3.8-flash"
$env:GEMINI_IMAGE_MODEL = "gemini-3.1-flash-image"
```

## Workflow

1. Drop an MP4/MOV/WebM.
2. The browser samples fourteen chronological storyboard frames without uploading the full video.
3. The analysis model extracts product, packaging, talent, actions, application technique, before/after context, claims, and five concepts. When application is visible, two concepts are reserved for that observed action.
4. The image edits endpoint treats video frames as an identity asset library, removes captions/subtitles/video UI, and rebuilds the same model and products in a new composition guided by the supplied style references.
5. Each creative has an independent Image/GIF toggle and a download ratio selector for 1:1, 9:16, or 16:9. Images export as PNG; GIFs retain localized tilt, dab, jiggle, pulse, float, sparkle, and copy-shine motion without cropping the square composition.

## Notes

- Image generation has per-image API cost. Five base visuals are generated sequentially; GIF animation and encoding happen locally in the browser.
- Output typography is locked to Bricolage Grotesque for headlines, Montserrat Medium (500) for subheads, and Montserrat Regular (400) for body/CTA copy.
- Copy-safe rectangles are hard exclusion zones: models, products, props, and generated banner shapes must remain outside them.
- Exact packaging preservation depends on source-frame clarity. Use a video with several sharp close-ups of the front label.
- Keep legal/claims review in the publishing workflow; the analyzer is instructed to use only visibly supported claims.
