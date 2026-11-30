const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const JOYUN_BRAND_SYSTEM = require('./public/brand-system.js');

// ── Load .env file if present ─────────────────────────────────────────────────
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  fs.readFileSync(envPath, 'utf8').split('\n').forEach(line => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    const eq = trimmed.indexOf('=');
    if (eq < 1) return;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    if (key && !(key in process.env)) process.env[key] = val;
  });
}

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT || 4173);
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const GEMINI_ANALYSIS_MODEL = process.env.GEMINI_ANALYSIS_MODEL || 'gemini-3.8-flash';
const GEMINI_IMAGE_MODEL = process.env.GEMINI_IMAGE_MODEL || 'gemini-3.1-flash-image';
const SOURCE_VIDEO_PATH = process.env.SOURCE_VIDEO_PATH || '';
const MAX_BODY = 42 * 1024 * 1024;

const CONCEPT_GRADIENT_INDEX = { lineup: 0, model: 1, texture: 2, ingredient: 4, offer: 5 };
const CONCEPT_LAYOUTS = {
  lineup: {
    name: 'top-left copy, model on right',
    align: 'left',
    subjectUse: 'Stage the model on the RIGHT half of the canvas (half-body or bust shot). Her ENTIRE head, crown, and voluminous hair must be completely visible, crisp, and uncropped, with comfortable natural headroom above. The hero product lineup is arranged on a pedestal in the LOWER-LEFT. The UPPER-LEFT quadrant is clean open studio gradient for headline copy.'
  },
  model: {
    name: 'top-right copy, model on left',
    align: 'right',
    subjectUse: 'Stage the model on the LEFT half of the canvas (half-body or bust shot, looking radiant). Her ENTIRE head, crown, and full hair silhouette must be 100% visible, natural, and completely inside the frame without any cropping or fading at the top. The hero product sits in the LOWER-RIGHT foreground. The UPPER-RIGHT quadrant is clean open studio gradient for headline copy.'
  },
  texture: {
    name: 'top-left copy, texture on right',
    align: 'left',
    subjectUse: 'Reserve the entire UPPER-LEFT rectangle (left 52%, top 36%) as plain, uninterrupted gradient for copy. Stage the rich macro texture and open product on the RIGHT. If a model is included, keep her face entirely below the copy zone or on the LOWER-RIGHT; no hair, face, hand, product, prop, bubble, or utensil may enter the protected copy rectangle.'
  },
  ingredient: {
    name: 'top-right copy, model on left',
    align: 'right',
    subjectUse: 'Stage the model on the LEFT side of the canvas with complete uncropped head, crown, and hair fully visible. Botanical ingredients and product jars float across the center/right. The UPPER-RIGHT quadrant has clean open studio gradient for headline copy.'
  },
  offer: {
    name: 'top-left copy, model on right',
    align: 'left',
    subjectUse: 'Reserve the entire UPPER-LEFT rectangle (left 50%, top 36%) as plain, uninterrupted gradient for copy. Position the model on the RIGHT half with her face, crown, hair, hands, and shoulders completely outside that protected rectangle. Arrange products along the LOWER-RIGHT or bottom edge. No subject, product, prop, bubble, graphic bar, label plate, or decorative shape may enter the copy zone.'
  }
};

function brandGradientForConcept(concept = {}) {
  const index = CONCEPT_GRADIENT_INDEX[concept.id] ?? 0;
  return JOYUN_BRAND_SYSTEM.gradients[index % JOYUN_BRAND_SYSTEM.gradients.length];
}

function layoutForConcept(concept = {}) {
  return CONCEPT_LAYOUTS[concept.id] || CONCEPT_LAYOUTS.lineup;
}

function isHexColor(value) {
  return /^#[0-9a-f]{6}$/i.test(String(value || '').trim());
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff'
};

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('Request is too large.'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(Object.assign(new Error('Invalid JSON body.'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

function extractOutputText(payload) {
  if (payload.output_text) return payload.output_text;
  for (const item of payload.outputs || payload.output || []) {
    if (item.type === 'text' && item.text) return item.text;
    for (const part of item.content || []) {
      if ((part.type === 'output_text' || part.type === 'text') && part.text) return part.text;
    }
  }
  return '';
}

function imageInput(dataUrl) {
  const match = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/is.exec(String(dataUrl || ''));
  if (!match) throw Object.assign(new Error('A valid base64 image is required.'), { status: 400 });
  return { type: 'image', mime_type: match[1].toLowerCase(), data: match[2] };
}

function fallbackMotionPlan(concept = {}) {
  const plans = {
    lineup: {
      scene: 'held-product-jiggle',
      label: 'Held product micro-jiggle',
      regions: [{ role: 'product group', motion: 'jiggle', x: .08, y: .50, width: .44, height: .44, intensity: .55 }]
    },
    model: {
      scene: 'application-gesture',
      label: 'Head tilt + application gesture',
      regions: [
        { role: 'head', motion: 'tilt', x: .05, y: .08, width: .52, height: .58, intensity: .45 },
        { role: 'applicator hand', motion: 'jiggle', x: .16, y: .22, width: .58, height: .42, intensity: .55 }
      ]
    },
    texture: {
      scene: 'texture-activation',
      label: 'Boba texture pulse',
      regions: [{ role: 'cream or boba texture', motion: 'pulse', x: .48, y: .28, width: .46, height: .54, intensity: .55 }]
    },
    ingredient: {
      scene: 'floating-ingredients',
      label: 'Floating ingredients',
      regions: [
        { role: 'floating product', motion: 'float', x: .55, y: .42, width: .38, height: .42, intensity: .5 },
        { role: 'ingredient cluster', motion: 'drift', x: .48, y: .20, width: .48, height: .66, intensity: .4 }
      ]
    },
    offer: {
      scene: 'portrait-sparkle',
      label: 'Portrait tilt + copy shine',
      regions: [{ role: 'head', motion: 'tilt', x: .48, y: .10, width: .46, height: .58, intensity: .4 }]
    }
  };
  return plans[concept.id] || plans.lineup;
}

async function planMotion(image, concept = {}) {
  const fallback = fallbackMotionPlan(concept);
  const prompt = `Inspect this finished square beauty-ad image and create a subtle, element-specific looping motion plan inspired by premium cutout collage animation.

The background and overall canvas MUST remain completely still. Never animate the entire image and never use camera zoom.
Identify tight bounding boxes around only real visible elements that can move independently, such as:
- the model's complete head/hair for a tiny natural head tilt;
- a hand holding or applying the product for a light jiggle/dab;
- one product pack for a tiny bounce;
- cream, boba beads, bubbles, flowers or ingredient clusters for a pulse/float.

Creative direction: ${concept.id || 'lineup'} / ${concept.name || 'beauty creative'}.
Preferred scene: ${fallback.scene}. Locate the actual visible elements; do not blindly reuse suggested coordinates.
Use no more than 3 non-overlapping regions. Exclude all campaign headline/support/CTA areas. Keep motion subtle and premium.

Return ONLY JSON:
{"scene":"short-id","label":"short user-facing label","regions":[{"role":"visible element","motion":"tilt|jiggle|pulse|float|drift","x":0.0,"y":0.0,"width":0.0,"height":0.0,"intensity":0.5}]}

Coordinates are normalized 0 to 1 from the top-left. Boxes must be tight around the visible element, have width/height between .08 and .65, and stay inside the image.`;
  try {
    const payload = await geminiInteraction({
      model: GEMINI_ANALYSIS_MODEL,
      input: [{ type: 'text', text: prompt }, imageInput(image)],
      response_format: { type: 'text', mime_type: 'application/json' }
    });
    const result = safeJson(extractOutputText(payload));
    const normalizeCoordinate = value => {
      const number = Number(value) || 0;
      return number > 1 ? number / 1000 : number;
    };
    const regions = (Array.isArray(result.regions) ? result.regions : []).slice(0, 3).map(region => {
      const x = Math.max(0, Math.min(.92, normalizeCoordinate(region.x)));
      const y = Math.max(0, Math.min(.92, normalizeCoordinate(region.y)));
      const width = Math.max(.08, Math.min(.65, normalizeCoordinate(region.width) || .2, 1 - x));
      const height = Math.max(.08, Math.min(.65, normalizeCoordinate(region.height) || .2, 1 - y));
      const allowed = ['tilt', 'jiggle', 'pulse', 'float', 'drift'];
      return {
        role: String(region.role || 'visual element').slice(0, 80),
        motion: allowed.includes(region.motion) ? region.motion : 'float',
        x, y, width, height,
        intensity: Math.max(.2, Math.min(.8, Number(region.intensity) || .45))
      };
    });
    if (!regions.length) return fallback;
    return {
      scene: String(result.scene || fallback.scene).slice(0, 80),
      label: String(result.label || fallback.label).slice(0, 80),
      regions
    };
  } catch (error) {
    console.warn('[motion-plan] Falling back to concept plan:', error.message);
    return fallback;
  }
}

// Robust JSON extractor — handles markdown fences, preamble text, trailing text
function safeJson(text) {
  const s = String(text || '').trim();

  // 1. Try raw parse
  try { return JSON.parse(s); } catch {}

  // 2. Strip ```json ... ``` or ``` ... ``` fences
  const stripped = s
    .replace(/^[\s\S]*?```(?:json)?\s*/i, '')
    .replace(/\s*```[\s\S]*$/i, '')
    .trim();
  try { return JSON.parse(stripped); } catch {}

  // 3. Extract the outermost { ... } block
  const first = s.indexOf('{');
  const last = s.lastIndexOf('}');
  if (first !== -1 && last > first) {
    try { return JSON.parse(s.slice(first, last + 1)); } catch {}
  }

  // 4. Same on the stripped version
  const sf = stripped.indexOf('{');
  const sl = stripped.lastIndexOf('}');
  if (sf !== -1 && sl > sf) {
    try { return JSON.parse(stripped.slice(sf, sl + 1)); } catch {}
  }

  throw new Error('Could not extract valid JSON from model response');
}

function serveSourceVideo(req, res) {
  if (!SOURCE_VIDEO_PATH || !fs.existsSync(SOURCE_VIDEO_PATH)) {
    return sendJson(res, 404, { error: 'No runtime source video is mounted.' });
  }
  const stat = fs.statSync(SOURCE_VIDEO_PATH);
  const range = req.headers.range;
  const headers = { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'cache-control': 'no-store' };
  if (!range) {
    res.writeHead(200, { ...headers, 'content-length': stat.size });
    if (req.method === 'HEAD') return res.end();
    return fs.createReadStream(SOURCE_VIDEO_PATH).pipe(res);
  }
  const match = /bytes=(\d*)-(\d*)/.exec(range);
  const start = match?.[1] ? Number(match[1]) : 0;
  const end = match?.[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
  if (!match || start > end || start >= stat.size) {
    res.writeHead(416, { 'content-range': `bytes */${stat.size}` });
    return res.end();
  }
  res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${stat.size}`, 'content-length': end - start + 1 });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(SOURCE_VIDEO_PATH, { start, end }).pipe(res);
}

function saveCreative(body) {
  const match = /^data:image\/png;base64,(.+)$/s.exec(body.image || '');
  if (!match) throw Object.assign(new Error('A PNG data URL is required.'), { status: 400 });
  const slug = String(body.slug || `creative-${body.index || 1}`)
    .toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '') || 'creative';
  const outputDir = path.join(ROOT, 'generated');
  fs.mkdirSync(outputDir, { recursive: true });
  const filename = `${String(Number(body.index || 1)).padStart(2, '0')}-${slug}.png`;
  const outputPath = path.join(outputDir, filename);
  fs.writeFileSync(outputPath, Buffer.from(match[1], 'base64'));
  return { filename, bytes: fs.statSync(outputPath).size };
}

function saveAnimation(body) {
  const match = /^data:image\/gif;base64,(.+)$/s.exec(body.image || '');
  if (!match) throw Object.assign(new Error('A GIF data URL is required.'), { status: 400 });
  const slug = String(body.slug || `creative-${body.index || 1}`)
    .toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '') || 'creative';
  const outputDir = path.join(ROOT, 'generated');
  fs.mkdirSync(outputDir, { recursive: true });
  const filename = `${String(Number(body.index || 1)).padStart(2, '0')}-${slug}.gif`;
  const outputPath = path.join(outputDir, filename);
  fs.writeFileSync(outputPath, Buffer.from(match[1], 'base64'));
  return { filename, bytes: fs.statSync(outputPath).size };
}

async function geminiInteraction(body) {
  if (!GEMINI_API_KEY) throw Object.assign(new Error('GEMINI_API_KEY is not configured on the server.'), { status: 503 });
  const input = Array.isArray(body.input) ? body.input : [{ type: 'text', text: String(body.input || '') }];
  const parts = input.map(item => item.type === 'image'
    ? { inlineData: { mimeType: item.mime_type, data: item.data } }
    : { text: String(item.text || '') });
  const generationConfig = body.response_format?.type === 'image'
    ? {
        responseModalities: ['TEXT', 'IMAGE'],
        imageConfig: {
          aspectRatio: body.response_format.aspect_ratio || '1:1',
          imageSize: body.response_format.image_size || '1K'
        }
      }
    : { responseMimeType: body.response_format?.mime_type || 'text/plain' };
  const model = encodeURIComponent(body.model);
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: {
      'x-goog-api-key': GEMINI_API_KEY,
      'content-type': 'application/json'
    },
    body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = payload?.error?.message || `Gemini request failed (${response.status}).`;
    throw Object.assign(new Error(message), { status: response.status >= 500 ? 502 : response.status });
  }
  const responseParts = payload?.candidates?.[0]?.content?.parts || [];
  const textPart = responseParts.find(part => typeof part.text === 'string');
  const imagePart = responseParts.find(part => part.inlineData?.data);
  return {
    output_text: textPart?.text || '',
    output_image: imagePart ? {
      data: imagePart.inlineData.data,
      mime_type: imagePart.inlineData.mimeType || 'image/png'
    } : null
  };
}

async function geminiChat(body) {
  if (!GEMINI_API_KEY) throw Object.assign(new Error('GEMINI_API_KEY is not configured on the server.'), { status: 503 });
  const instruction = String(body.instruction || '').trim();
  if (!instruction) throw Object.assign(new Error('Write a message for the creative copilot.'), { status: 400 });
  const concept = body.concept || {};
  const analysis = body.analysis || {};
  const history = Array.isArray(body.history) ? body.history.slice(-10) : [];
  const referenceCount = Math.max(0, Math.min(Number(body.referenceCount) || 0, 3));
  const targetName = String(concept.name || '').trim();
  const system = `You are the Creative Copilot inside an advertising image studio. Help refine one selected campaign image.
Return only JSON: {"action":"edit"|"chat","reply":"short helpful response","editInstruction":"complete image editing instruction or empty string"}.
Choose edit for a requested visual change to the tagged image. Rewrite it precisely while preserving all unmentioned product, model, composition, and brand details. Choose chat for questions or unclear requests. Keep reply under 35 words. Never claim an edit already happened.`;
  const context = `Tagged image: ${targetName || 'none'}
Brand: ${analysis.brand || 'unknown'}
Product: ${analysis.product || 'unknown'}
Packaging: ${analysis.packaging || 'unknown'}
Exact label: ${JSON.stringify(analysis.labelText || {})}
Texture: ${analysis.textureDetails || 'unknown'}
Product text colors: ${JSON.stringify(analysis.productTextColors || {})}
Creative concept: ${concept.composition || 'unknown'}
Brandbook: Bricolage Grotesque headline, Montserrat Medium subhead, Montserrat Regular body, Joyun approved palette and gradients, localized copy-safe zone that varies by concept.
Attached references: ${referenceCount}`;
  const transcript = history
    .filter(message => ['user', 'assistant'].includes(message?.role) && typeof message.content === 'string')
    .map(message => `${message.role.toUpperCase()}: ${message.content.slice(0, 1200)}`)
    .join('\n');
  const payload = await geminiInteraction({
    model: GEMINI_ANALYSIS_MODEL,
    input: `${system}\n\n${context}\n\nConversation:\n${transcript || '(none)'}\nUSER: ${instruction}`,
    response_format: { type: 'text', mime_type: 'application/json' }
  });
  let result;
  try { result = safeJson(extractOutputText(payload)); }
  catch { throw Object.assign(new Error('The creative copilot returned an unexpected response.'), { status: 502 }); }
  const action = result.action === 'edit' && targetName ? 'edit' : 'chat';
  return {
    action,
    reply: String(result.reply || (action === 'edit' ? 'I’ll make that change now.' : 'Please describe the visual change you want.')).slice(0, 500),
    editInstruction: action === 'edit' ? String(result.editInstruction || instruction).slice(0, 2400) : ''
  };
}

async function analyze(body) {
  const frames = Array.isArray(body.frames) ? body.frames.slice(0, 14) : [];
  if (frames.length < 2) throw Object.assign(new Error('At least two sampled frames are required.'), { status: 400 });

  // Keep prompt concise so the model returns clean JSON without preamble
  const prompt = `You are a creative director and forensic product analyst inspecting a product video to plan animated GIF ad creatives.

The SOURCE FRAMES are chronological video screenshots. First understand the complete video story across time, then identify product identity, user actions, application technique, formula behavior, and final skin result. The Joyun brandbook rules below provide the complete style direction.

VIDEO CONTEXT & ACTION ANALYSIS:
- Read the frames as a chronological storyboard, not as unrelated photos.
- Burned-in captions may be used only as contextual evidence for what the presenter is doing or naming; never copy their visual style or treat them as packaging text.
- Identify every meaningful action: opening, scooping, dispensing, crushing capsules, applying to face, rubbing/blending, holding the pack, and showing the result.
- Pay special attention to application gestures and product state on skin. Record the exact frame indices that show formula touching the face.
- If the model applies boba/capsule cream to her cheek or face, describe the gesture, tool/fingers, placement, amount, visible beads, and skin finish precisely.
- Build 1 or 2 of the five concepts around the strongest observed application action. Do not return five generic portraits or pack shots.
- Headlines and support lines must reflect what actually happens in the video and the exact product/texture observed. Do not invent unrelated benefits.

CRITICAL PRODUCT PACKAGING EXTRACTION:
- Inspect early frames (where the container is held, opened, or dispensed) and final frames (end card / brand card).
- Identify the EXACT physical container type: Is it an inverted flexible squeeze tube standing on a flat-bottom flip cap? An upright pump bottle? A jar? (DO NOT invent a generic upright bottle if an inverted squeeze tube is shown!)
- State the exact body colors, gradient, cap type, cap color, and formula texture (e.g. pale green whipped cream / mochi foam).
- Read the EXACT brand name from the tube or end card (e.g. 'joyun', stacked 'jo / yu / n').
- Read the EXACT product title from the packaging (e.g. 'Centella HydraBright Whipped Cleanser').
- Transcribe every readable front-label line separately. Do not guess unreadable words.
- Describe the product formula/texture precisely: color, transparency, viscosity, particles, capsules, pearls, foam peaks or gel structure.
- Return the zero-based index of the clearest frame showing the complete front-facing product label.
- Ignore burned-in captions (like 'CLEANSER OR WHIPPED CREAM?!') — those are video overlays, not brand names!

COMPOSITION RULES:
- The model and product must be separate layers on a fresh gradient/studio background.
- Every concept uses the explicit localized copy-safe region in its composition. Treat that rectangle as a hard exclusion zone for all visual subjects.
- Only that specified copy region must stay clear. Use every other part of the square for the model, products and props.
- A copy-safe region means plain uninterrupted gradient only: never place a face, hair, hand, product, prop, bubble, utensil, botanical, shadow, or highlight inside it.
- Never generate empty banners, solid rectangles, dark boxes, placeholder pills, label plates, blank buttons, bars, frames, or campaign-text containers. The application adds all campaign typography and CTA elements afterward.
- The complete head, hair, hands and product must remain inside the canvas with breathing room. Never crop the crown of the head when open space is available.

JOYUN BRANDBOOK SYSTEM (AUTHORITATIVE):
- Write every headline as a short setup phrase plus a punchy 1-2 word hero hook.
- Put the most memorable benefit, product descriptor, or campaign phrase in "emphasis" and copy it exactly from the headline.
- Use Bricolage Grotesque only for headlines, Montserrat Medium (500) for subheads/support lines, and Montserrat Regular (400) for body copy. Do not propose other typefaces or decorative outlines.
- Match the brandbook hierarchy: headline 120pt, subhead 90pt and body 30pt at the 1920 x 1080 reference scale. The app scales this proportionally for looping square GIFs.
- Use Joyun core colors: Periwinkle #D072F7, Superglow #FDF179, Dark Mauve #4E2769, white and black.
- Approved supporting colors are Cloud Dew #B3DFFF, Herbal Haze #BFE0B1, Sunset Glow #FCCA92, Golden Cream #FCF2BD, Blush Nectar #FFB6D4, Mauve Mist #D5BDF9, Calming Mint #C1E5D8 and Petal Milk #F0CCEF.
- Art direction is softly iridescent, textural, airy and luminous, with glossy reflections, transparent lab glass, bubbles, foam and botanical ingredients used only below the text-safe zone.
- Keep the emphasis visually useful: concrete, catchy, and never filler words such as "the", "your", "for", or "and".
- Derive productTextColors from the actual package only when they belong to the Joyun packaging or brand palette; otherwise use Dark Mauve #4E2769, Periwinkle #D072F7 and white #FFFFFF.

Output ONLY the following JSON object. No markdown, no prose, no explanation. Begin with { and end with }.

{
  "brand": "exact brand name (check tube & end card)",
  "product": "exact product title (e.g. Centella HydraBright Whipped Cleanser)",
  "videoSummary": "chronological summary of the hook, product reveal, texture demonstration, application action and final result",
  "observedActions": [{"action":"exact observed action","startFrameIndex":0,"endFrameIndex":0,"visualDetails":"gesture, tool/fingers, formula state and location"}],
  "applicationFrameIndices": [0],
  "applicationDetails": "precise description of how the model applies the product, where it touches the face, visible beads/cream and resulting finish; empty only if no application is visible",
  "packaging": "detailed physical container description: container type (e.g. inverted squeeze tube standing on flat lime-green flip cap), gradient colors, cap design, stacked logo, label typography, formula texture",
  "labelText": {"brandWordmark":"","productName":"","ingredientLine":"","benefitLine":"","netContent":""},
  "textureDetails": "exact formula texture, color, translucency, viscosity and visible particles/capsules",
  "bestProductFrameIndex": 0,
  "model": "person description: skin tone, hair, wardrobe, notable gesture",
  "palette": ["#hex","#hex","#hex","#hex"],
  "gradient": ["#hex","#hex"],
  "productTextColors": {"primary":"#hex","accent":"#hex","outline":"#hex"},
  "fontDirection": "type style description",
  "sourceOverlaysToRemove": ["every caption and video UI text visible in the frames"],
  "cleanAssetPlan": {"model":"","products":"","props":""},
  "observedClaims": [],
  "visualMotifs": [],
  "concepts": [
    {"id":"lineup","name":"Product lineup","headline":"","emphasis":"","support":"","price":"","cta":"SHOP NOW","composition":"Top-left headline; model on right with full uncropped head and hair, exact products in lower-left."},
    {"id":"model","name":"Application moment or model hero","headline":"","emphasis":"","support":"","price":"","cta":"SHOP NOW","sourceMoment":"exact observed action this concept is based on","referenceFrameIndices":[0],"composition":"If application is observed: same model actively performing that exact application gesture with protected top-right copy zone; otherwise model hero on left."},
    {"id":"texture","name":"Application close-up or texture proof","headline":"","emphasis":"","support":"","price":"","cta":"SHOP NOW","sourceMoment":"exact observed texture/application moment","referenceFrameIndices":[0],"composition":"Protected plain-gradient upper-left copy zone; if application is observed show macro cheek application on right; otherwise macro texture and product on right."},
    {"id":"ingredient","name":"Ingredient world","headline":"","emphasis":"","support":"","price":"","cta":"SHOP NOW","composition":"Top-right headline; model on left with full head visible, ingredients and products on center-right."},
    {"id":"offer","name":"Promo poster","headline":"","emphasis":"","support":"","price":"","cta":"SHOP NOW","composition":"Protected plain-gradient upper-left copy zone; model entirely on right; products lower-right or along bottom."}
  ]
}

Fill in every empty string with accurate values derived from the frames and references. Keep headlines short (3 to 5 words max), with the strongest 1-2 words as the emphasis. Keep support lines short (5 to 8 words max). If price is not explicitly shown in frames, leave price as empty string "". When application is visible, concepts with ids "model" and "texture" must be the two application-led variations and must include valid referenceFrameIndices. Output ONLY JSON.`;

  const content = [{ type: 'text', text: prompt }];
  // All frames at high detail so labels, packaging, and end-cards can be read clearly
  frames.forEach(frame => content.push(imageInput(frame)));

  const payload = await geminiInteraction({
    model: GEMINI_ANALYSIS_MODEL,
    input: content,
    response_format: { type: 'text', mime_type: 'application/json' }
  });

  const text = extractOutputText(payload);
  if (!text) throw Object.assign(new Error('The analysis model returned no text.'), { status: 502 });

  let result;
  try {
    result = safeJson(text);
  } catch (parseError) {
    console.error('[analyze] Raw model response:', text.slice(0, 500));
    throw Object.assign(new Error('Analysis failed — model returned unexpected format. Please try again.'), { status: 502 });
  }

  const core = JOYUN_BRAND_SYSTEM.colors.core;
  const secondary = JOYUN_BRAND_SYSTEM.colors.secondary;
  const suppliedTextColors = result.productTextColors || {};
  result.brand = JOYUN_BRAND_SYSTEM.name;
  result.palette = [
    core.periwinkle, core.superglow, core.darkMauve,
    secondary.cloudDew, secondary.herbalHaze, secondary.blushNectar,
    secondary.mauveMist, secondary.calmingMint
  ];
  result.gradient = [JOYUN_BRAND_SYSTEM.gradients[0].from, JOYUN_BRAND_SYSTEM.gradients[0].to];
  result.productTextColors = {
    primary: isHexColor(suppliedTextColors.primary) ? suppliedTextColors.primary : core.darkMauve,
    accent: isHexColor(suppliedTextColors.accent) ? suppliedTextColors.accent : core.periwinkle,
    outline: isHexColor(suppliedTextColors.outline) ? suppliedTextColors.outline : core.white
  };
  result.fontDirection = 'Bricolage Grotesque headline; Montserrat Medium subhead; Montserrat Regular body copy. Type is clean and unoutlined, following the brandbook hierarchy.';
  result.brandSystem = JOYUN_BRAND_SYSTEM;
  result.labelText = result.labelText && typeof result.labelText === 'object' ? result.labelText : {};
  result.textureDetails = String(result.textureDetails || result.packaging || '').slice(0, 1200);
  result.bestProductFrameIndex = Math.max(0, Math.min(frames.length - 1, Number(result.bestProductFrameIndex) || 0));
  result.visualMotifs = [...new Set([
    ...(Array.isArray(result.visualMotifs) ? result.visualMotifs : []),
    ...JOYUN_BRAND_SYSTEM.imagery.materials
  ])].slice(0, 8);
  result.videoSummary = String(result.videoSummary || '').slice(0, 1800);
  result.observedActions = (Array.isArray(result.observedActions) ? result.observedActions : [])
    .filter(action => action && typeof action === 'object')
    .map(action => ({
      action: String(action.action || '').slice(0, 300),
      startFrameIndex: Math.max(0, Math.min(frames.length - 1, Number(action.startFrameIndex) || 0)),
      endFrameIndex: Math.max(0, Math.min(frames.length - 1, Number(action.endFrameIndex) || Number(action.startFrameIndex) || 0)),
      visualDetails: String(action.visualDetails || '').slice(0, 900)
    }))
    .filter(action => action.action);
  result.applicationFrameIndices = [...new Set((Array.isArray(result.applicationFrameIndices) ? result.applicationFrameIndices : [])
    .map(Number)
    .filter(index => Number.isInteger(index) && index >= 0 && index < frames.length))].slice(0, 6);
  result.applicationDetails = String(result.applicationDetails || '').slice(0, 1600);

  // Ensure concepts array exists and has 5 entries
  if (!Array.isArray(result.concepts) || result.concepts.length < 5) {
    result.concepts = (result.concepts || []).concat([
      { id: 'lineup', name: 'Product lineup', headline: 'Your routine, fully upgraded', support: 'Five steps to cleaner, brighter skin', price: '', cta: 'SHOP NOW', composition: 'Studio pack-shot scene on gradient' },
      { id: 'model', name: 'Model hero', headline: 'Glow that speaks for itself', support: 'Editorial beauty for every routine', price: '', cta: 'SHOP NOW', composition: 'Model hero on gradient background' },
      { id: 'texture', name: 'Texture proof', headline: 'Feel the difference instantly', support: 'Rich texture, clean ingredients, real results', price: '', cta: 'SHOP NOW', composition: 'Protected plain-gradient upper-left copy zone; macro texture and product on right; any model stays below or right of copy.' },
      { id: 'ingredient', name: 'Ingredient world', headline: 'Powered by what works', support: 'Science-backed actives in every drop', price: '', cta: 'SHOP NOW', composition: 'Ingredient graphic world' },
      { id: 'offer', name: 'Promo poster', headline: 'Your best skin deal yet', support: 'Limited offer on the full routine', price: '', cta: 'SHOP NOW', composition: 'Protected plain-gradient upper-left copy zone; model entirely on right; products lower-right or along bottom.' }
    ].slice(result.concepts ? result.concepts.length : 0, 5));
  }

  // When application is visible, guarantee two action-led variations instead
  // of allowing the model to drift back to five generic pack shots.
  if (result.applicationFrameIndices.length) {
    const action = result.applicationDetails
      || result.observedActions.find(item => /apply|face|cheek|skin|blend|rub|press/i.test(item.action))?.visualDetails
      || 'The model applies the observed product formula to her face exactly as shown in the source frames.';
    const applicationConcepts = {
      model: {
        name: 'Application moment',
        sourceMoment: action,
        referenceFrameIndices: result.applicationFrameIndices.slice(0, 3),
        composition: 'Same model actively performing the observed application gesture on the LEFT, with the exact visible product amount and texture on skin; protected plain-gradient UPPER-RIGHT copy zone.'
      },
      texture: {
        name: 'Application close-up',
        sourceMoment: action,
        referenceFrameIndices: result.applicationFrameIndices.slice(-3),
        composition: 'Protected plain-gradient UPPER-LEFT copy zone; macro cheek/face application on the RIGHT, matching the exact boba beads or cream texture, gesture, tool/fingers and skin placement from the source frames.'
      }
    };
    result.concepts = result.concepts.map(concept => applicationConcepts[concept.id]
      ? { ...concept, ...applicationConcepts[concept.id] }
      : concept);
  }

  return result;
}

async function generate(body) {
  const sourceFrames = Array.isArray(body.sourceFrames) ? body.sourceFrames.slice(0, 14) : [];
  const concept = body.concept || {};
  const analysis = body.analysis || {};
  if (!sourceFrames.length) throw Object.assign(new Error('At least one source-video frame is required.'), { status: 400 });

  const overlaysToRemove = (analysis.sourceOverlaysToRemove || []).join(', ')
    || 'all subtitles, TikTok/Reels captions, social handles, watermarks, progress bars, emoji stickers, video UI';

  const brandName = analysis.brand || 'joyun';
  const productName = analysis.product || 'Centella HydraBright Whipped Cleanser';
  const packagingDesc = analysis.packaging || 'Inverted flexible squeeze tube standing on a flat, round neon lime-green flip-top cap at the bottom. Body is a smooth pastel mint-green to lime gradient with ribbed crimp seal at the top. Teal vertically stacked logo and product lettering. Pale-green whipped cream / foam texture.';
  const labelText = analysis.labelText && typeof analysis.labelText === 'object' ? analysis.labelText : {};
  const textureDetails = analysis.textureDetails || packagingDesc;
  const personDesc = analysis.model || 'same person as in source frames';
  const brandGradient = brandGradientForConcept(concept);
  const layout = layoutForConcept(concept);

  const prompt = `Create one polished 1:1 square DTC beauty advertising creative. Concept: "${concept.name || 'Product hero'}".

══════════ #1 PRIORITY: EXACT PRODUCT PACKAGING ══════════
The SOURCE FRAMES contain the REAL product that must appear in this creative.
Carefully study every frame (especially the early product-holding frames) to identify the exact physical product:

Brand: ${brandName}
Product: ${productName}
Video story: ${analysis.videoSummary || 'Use the chronological source frames to understand the full product demonstration.'}
Observed video actions: ${JSON.stringify(analysis.observedActions || [])}
Observed application details: ${analysis.applicationDetails || 'No application action was reliably identified.'}
This concept must visualize: ${concept.sourceMoment || concept.composition || 'the selected product story'}
Packaging details: ${packagingDesc}
Exact readable front-label text: ${JSON.stringify(labelText)}
Exact product texture: ${textureDetails}

PHYSICAL CONTAINER ENFORCEMENT:
• If the product is an inverted squeeze tube, YOU MUST RENDER AN INVERTED SQUEEZE TUBE standing on its flat round flip-top cap at the bottom, with a broad sealed crimp at the top.
• DO NOT generate an upright shampoo bottle, pump bottle, or jar with a cap on top.
• The packaging colors, cap color, label design, and formula texture (e.g. pale green whipped cream / mochi foam) must match the real source packaging faithfully.
• Place the product as a crisp, separate, professional studio hero pack shot.
• Treat the clearest front-facing product in the PRIMARY PRODUCT REFERENCE as an immutable identity asset. Preserve its silhouette, cap, logo placement, label hierarchy, spelling and material finish.
• Every displayed container must face forward. Never invent a back label, barcode, substitute logo, decorative icon, extra line of text or alternate package variant.
• If a tiny label line cannot be reproduced reliably, keep that region visually faithful and uncluttered instead of inventing characters.
• Match the formula texture exactly. Do not turn capsules into bubbles, jelly pearls into foam, cream into gel, or change translucency, particle size, color or viscosity.
• Use no more than two product containers unless the source clearly proves distinct products. Do not create random duplicate packs.
• For an application-led concept, reproduce the observed action—not a generic portrait. Match the same cheek/face location, hand or applicator gesture, amount of product, visible boba/capsule beads, and on-skin formula state shown in the ACTION REFERENCE frames.
══════════════════════════════════════════════════════════

══════════ #2 PRIORITY: FULL UNTRUNCATED TALENT & DYNAMIC LAYOUT ══════════
CRITICAL TALENT & HEADROOM INSTRUCTIONS:
• THE MODEL'S ENTIRE HEAD, CROWN, FOREHEAD, AND FULL HAIR SILHOUETTE MUST BE COMPLETELY VISIBLE AND UNCROPPED.
• NEVER cut off, clip, crop, fade, or artificially blur the top of the model's head or hair!
• Frame the talent naturally (bust-up or waist-up) with comfortable breathing room / headroom between the top of her hair and the frame edge.
• No horizontal fades, no feathered cutoffs, no artificial vignettes or gradient masks cutting through the hair or forehead.
• Utilize the entire canvas dynamically — do not crowd subjects or leave awkward empty voids.

SPECIFIC COMPOSITION FOR THIS CREATIVE (${concept.name || 'Creative'}):
${layout.subjectUse}
══════════════════════════════════════════════════════════════════════════════

THIS IS NOT a screenshot restyle. This IS a fully recomposed advertising image.

SOURCE FRAMES provide identity assets — the same person, the same EXACT product packaging, reusable props. Do NOT keep the original frame composition, background, or any text.

The encoded JOYUN BRANDBOOK provides the style direction. Do not borrow packaging, labels, textures or product shapes from any unrelated reference.

MANDATORY CAPTION & UI REMOVAL — strip every one of these:
${overlaysToRemove}
Every burned-in subtitle, caption, @handle, #hashtag, emoji, watermark, progress bar, like/comment counter, platform icon — if it looks like video-native text, remove it completely.

COMPOSITION: ${concept.composition || `Hero model with separate product in foreground, clean gradient background (${layout.name})`}

ART DIRECTION:
- Background: the Joyun brandbook "${brandGradient.name}" gradient from ${brandGradient.from} to ${brandGradient.to} at ${brandGradient.angle} degrees. This gradient is authoritative; do not substitute colors.
- Featured person: ${personDesc} — editorially posed and relit against the new gradient background, NOT onto their original video background
- Product: THE EXACT packaging from the source frames (described above) — shown as a clean isolated hero element with realistic reflections and contact shadow, clearly readable label
- Lighting and finish: ${JOYUN_BRAND_SYSTEM.imagery.direction}
- Brand palette: Periwinkle #D072F7, Superglow #FDF179, Dark Mauve #4E2769, Cloud Dew #B3DFFF, Herbal Haze #BFE0B1, Blush Nectar #FFB6D4, Mauve Mist #D5BDF9 and Calming Mint #C1E5D8 only.
- Depth: intentional foreground / midground / background separation
- Fill all canvas space organically with a balanced, uncropped composition, keeping the model's complete crown and hair fully visible.

DO NOT render any overlay headline, price, CTA, floating logo, caption or UI inside the image. The authentic brand wordmark and label text physically printed on the product packaging are required and must remain visible; only campaign typography is added by the app afterward.
Do not render empty banners, solid rectangles, dark boxes, placeholder pills, blank buttons, label plates, bars, frames, or decorative text containers. Keep the designated copy-safe rectangle as plain uninterrupted gradient with no face, hair, hand, product, prop, bubble, utensil, botanical, shadow, or highlight crossing into it.

Visual motifs: ${(analysis.visualMotifs || []).join(', ') || 'glossy gradients, soft sparkles'}

FINAL SELF-CHECK:
✓ Product packaging matches the SOURCE FRAMES exactly (shape, color, label, cap)
✓ The full head, crown, and hair silhouette are completely inside the canvas with headroom — zero cutoffs or hair fades
✓ Layout matches ${layout.name} with all elements positioned naturally
✓ All non-copy space is used intentionally; products remain fully visible and grounded
✓ Zero video captions or social-video UI visible
✓ Background is a fresh gradient studio — not the video scene
✓ Model is editorially posed on the new background
✓ Product is a clean, separate, fully readable hero element
✓ No overlay text outside the authentic physical packaging label
✓ Looks like a professional campaign photo shoot`;

  // Build content: prompt text first, then label what's what explicitly
  const content = [{ type: 'text', text: prompt }];
  const actionIndices = [...new Set((Array.isArray(concept.referenceFrameIndices) ? concept.referenceFrameIndices : [])
    .map(Number)
    .filter(index => Number.isInteger(index) && index >= 0 && index < sourceFrames.length))].slice(0, 4);
  if (actionIndices.length) {
    content.push({ type: 'text', text: 'PRIMARY ACTION REFERENCES — these chronological frames are authoritative for the exact application gesture, face location, tool/fingers, product amount, visible boba/capsules and on-skin texture. Recreate this observed action faithfully.' });
    actionIndices.forEach(index => content.push(imageInput(sourceFrames[index])));
  }
  content.push({ type: 'text', text: 'PRIMARY PRODUCT REFERENCE — copy the front-facing packaging, label layout and product texture from this frame with maximum fidelity.' });
  const bestFrameIndex = Math.max(0, Math.min(sourceFrames.length - 1, Number(analysis.bestProductFrameIndex) || 0));
  if (!actionIndices.includes(bestFrameIndex)) content.push(imageInput(sourceFrames[bestFrameIndex]));
  content.push({ type: 'text', text: 'ADDITIONAL CHRONOLOGICAL SOURCE FRAMES — use these to understand the complete product story and verify the same product, texture and person. Never blend different package views into invented labels.' });
  sourceFrames.forEach((dataUrl, index) => {
    if (index !== bestFrameIndex && !actionIndices.includes(index)) content.push(imageInput(dataUrl));
  });
  const payload = await geminiInteraction({
    model: GEMINI_IMAGE_MODEL,
    input: content,
    response_format: { type: 'image', aspect_ratio: '1:1', image_size: '1K' }
  });

  const outputImage = payload.output_image;
  if (!outputImage?.data) {
    throw Object.assign(new Error(extractOutputText(payload) || 'Gemini returned no generated image.'), { status: 502 });
  }
  const image = `data:${outputImage.mime_type || 'image/png'};base64,${outputImage.data}`;
  return { image, revisedPrompt: '', motionPlan: await planMotion(image, concept) };
}


async function editImage(body) {
  const image = typeof body.image === 'string' ? body.image : '';
  const references = Array.isArray(body.references) ? body.references.slice(0, 3) : [];
  const instruction = String(body.instruction || '').trim();
  const concept = body.concept || {};
  const analysis = body.analysis || {};
  const brandGradient = brandGradientForConcept(concept);
  const layout = layoutForConcept(concept);
  if (!image.startsWith('data:image/')) throw Object.assign(new Error('Choose a generated creative to edit.'), { status: 400 });
  if (!instruction) throw Object.assign(new Error('Describe the change you want to make.'), { status: 400 });
  const prompt = `Edit the TARGET CREATIVE according to this request: "${instruction}".
This is a precise image edit, not a new unrelated composition. Preserve every element the user did not ask to change, especially the same person, exact product packaging, brand colors, lighting and square framing. Layout: ${layout.name} (${layout.subjectUse}). Ensure the model's entire head, crown, and full hair silhouette remain 100% visible, natural, and completely uncropped with headroom. Use all canvas space organically.
Creative: ${concept.name || 'Campaign creative'}. Brand: ${analysis.brand || 'source brand'}. Product: ${analysis.product || 'source product'}. Packaging: ${analysis.packaging || 'match target exactly'}.
Packaging identity lock: preserve the exact front-label layout and spelling ${JSON.stringify(analysis.labelText || {})}, plus this texture: ${analysis.textureDetails || 'match the target exactly'}. Never replace capsules, pearls, gel, cream or foam with another texture and never invent packaging copy.
Joyun brandbook lock: preserve the ${brandGradient.name} background gradient (${brandGradient.from} to ${brandGradient.to}), softly iridescent premium finish and approved Joyun palette. Do not introduce off-brand background colors.
The application renders its own product-matched typography afterward. Do not render headlines, CTA, price, logo overlay, caption, watermark, or UI text into the image. Do not add or preserve empty banners, solid rectangles, dark boxes, placeholder pills, blank buttons, label plates, bars, frames, or decorative text containers. Keep the designated copy-safe region as plain uninterrupted gradient, with no face, hair, hand, product, prop, bubble, botanical, shadow, or highlight crossing into it. Reference images guide only the requested change.`;
  const content = [
    { type: 'text', text: prompt },
    { type: 'text', text: 'TARGET CREATIVE — edit this image and preserve unrequested details.' },
    imageInput(image)
  ];
  if (references.length) content.push({ type: 'text', text: 'USER REFERENCE IMAGES — visual guidance for the requested edit only.' });
  references.forEach(dataUrl => content.push(imageInput(dataUrl)));
  const payload = await geminiInteraction({
    model: GEMINI_IMAGE_MODEL,
    input: content,
    response_format: { type: 'image', aspect_ratio: '1:1', image_size: '1K' }
  });
  const outputImage = payload.output_image;
  if (!outputImage?.data) throw Object.assign(new Error(extractOutputText(payload) || 'Gemini returned no edited image.'), { status: 502 });
  const editedImage = `data:${outputImage.mime_type || 'image/png'};base64,${outputImage.data}`;
  return { image: editedImage, motionPlan: await planMotion(editedImage, concept) };
}

function serveStatic(req, res) {
  const requestPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const relative = requestPath === '/' ? 'index.html' : requestPath.replace(/^\/+/, '');
  const file = path.resolve(PUBLIC_DIR, relative);
  if (!file.startsWith(PUBLIC_DIR + path.sep) && file !== path.join(PUBLIC_DIR, 'index.html')) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  fs.stat(file, (error, stat) => {
    if (error || !stat.isFile()) { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'GET' && req.url === '/api/status') {
      return sendJson(res, 200, {
        configured: Boolean(GEMINI_API_KEY), analysisModel: GEMINI_ANALYSIS_MODEL, imageModel: GEMINI_IMAGE_MODEL,
        chatConfigured: Boolean(GEMINI_API_KEY), chatModel: GEMINI_ANALYSIS_MODEL,
        brandSystem: { name: JOYUN_BRAND_SYSTEM.name, version: 'brandbook-2026-02-10' },
        hasSourceVideo: Boolean(SOURCE_VIDEO_PATH && fs.existsSync(SOURCE_VIDEO_PATH)),
        sourceVideoName: SOURCE_VIDEO_PATH ? path.basename(SOURCE_VIDEO_PATH) : ''
      });
    }
    if ((req.method === 'GET' || req.method === 'HEAD') && req.url === '/api/source-video') return serveSourceVideo(req, res);
    if (req.method === 'POST' && req.url === '/api/analyze') {
      return sendJson(res, 200, await analyze(await readJson(req)));
    }
    if (req.method === 'POST' && req.url === '/api/generate') {
      return sendJson(res, 200, await generate(await readJson(req)));
    }
    if (req.method === 'POST' && req.url === '/api/chat') {
      return sendJson(res, 200, await geminiChat(await readJson(req)));
    }
    if (req.method === 'POST' && req.url === '/api/edit-image') {
      return sendJson(res, 200, await editImage(await readJson(req)));
    }
    if (req.method === 'POST' && req.url === '/api/save-creative') {
      return sendJson(res, 200, saveCreative(await readJson(req)));
    }
    if (req.method === 'POST' && req.url === '/api/save-animation') {
      return sendJson(res, 200, saveAnimation(await readJson(req)));
    }
    if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res);
    sendJson(res, 404, { error: 'Not found.' });
  } catch (error) {
    console.error(`[${new Date().toISOString()}]`, error.message);
    if (!res.headersSent) sendJson(res, error.status || 500, { error: error.message || 'Unexpected server error.' });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Ad Multiplier Studio running at http://127.0.0.1:${PORT}`);
  console.log(GEMINI_API_KEY
    ? `Gemini ready — analysis: ${GEMINI_ANALYSIS_MODEL}  image: ${GEMINI_IMAGE_MODEL}`
    : 'WARNING: GEMINI_API_KEY not set — analysis and generation are locked.');
});
