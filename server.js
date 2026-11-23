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
const API_KEY = process.env.OPENAI_API_KEY || '';
const ANALYSIS_MODEL = process.env.OPENAI_ANALYSIS_MODEL || 'gpt-5.6-sol';
const IMAGE_MODEL = process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2.5-flare';
const GROQ_API_KEY = process.env.GROQ_API_KEY || '';
const GROQ_MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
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
    subjectUse: 'Stage the rich macro texture demonstration and open product jar on the RIGHT side. The model is framed on the LOWER-LEFT side showing glowing skin, with complete uncropped head and hair. The UPPER-LEFT has clean open studio gradient for headline copy.'
  },
  ingredient: {
    name: 'top-right copy, model on left',
    align: 'right',
    subjectUse: 'Stage the model on the LEFT side of the canvas with complete uncropped head, crown, and hair fully visible. Botanical ingredients and product jars float across the center/right. The UPPER-RIGHT quadrant has clean open studio gradient for headline copy.'
  },
  offer: {
    name: 'top-center copy, centered hero',
    align: 'center',
    subjectUse: 'Centered editorial framing: The model is positioned in the center midground with her full head, hair, and crown completely visible with clear headroom above. Jars are arranged in the center lower foreground. The TOP-CENTER has clean open studio gradient for a bold headline banner.'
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
  '.ico': 'image/x-icon'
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
  for (const item of payload.output || []) {
    for (const part of item.content || []) {
      if (part.type === 'output_text' && part.text) return part.text;
    }
  }
  return '';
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

async function openaiJson(url, options) {
  if (!API_KEY) throw Object.assign(new Error('OPENAI_API_KEY is not configured on the server.'), { status: 503 });
  const response = await fetch(url, {
    ...options,
    headers: { authorization: `Bearer ${API_KEY}`, ...(options.headers || {}) }
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = payload?.error?.message || `OpenAI request failed (${response.status}).`;
    throw Object.assign(new Error(message), { status: response.status >= 500 ? 502 : response.status });
  }
  return payload;
}


async function groqChat(body) {
  if (!GROQ_API_KEY) throw Object.assign(new Error('GROQ_API_KEY is not configured on the server.'), { status: 503 });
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
  const messages = [
    { role: 'system', content: system }, { role: 'system', content: context },
    ...history.filter(message => ['user', 'assistant'].includes(message?.role) && typeof message.content === 'string')
      .map(message => ({ role: message.role, content: message.content.slice(0, 1200) })),
    { role: 'user', content: instruction }
  ];
  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { authorization: `Bearer ${GROQ_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model: GROQ_MODEL, messages, response_format: { type: 'json_object' }, temperature: 0.2, max_completion_tokens: 500 })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = payload?.error?.message || `Groq request failed (${response.status}).`;
    throw Object.assign(new Error(message), { status: response.status >= 500 ? 502 : response.status });
  }
  let result;
  try { result = safeJson(payload?.choices?.[0]?.message?.content || ''); }
  catch { throw Object.assign(new Error('The creative copilot returned an unexpected response.'), { status: 502 }); }
  const action = result.action === 'edit' && targetName ? 'edit' : 'chat';
  return {
    action,
    reply: String(result.reply || (action === 'edit' ? 'I’ll make that change now.' : 'Please describe the visual change you want.')).slice(0, 500),
    editInstruction: action === 'edit' ? String(result.editInstruction || instruction).slice(0, 2400) : ''
  };
}

async function analyze(body) {
  const frames = Array.isArray(body.frames) ? body.frames.slice(0, 12) : [];
  if (frames.length < 2) throw Object.assign(new Error('At least two sampled frames are required.'), { status: 400 });

  // Keep prompt concise so the model returns clean JSON without preamble
  const prompt = `You are a creative director and forensic product analyst inspecting a product video to plan static ad creatives.

Look only at the SOURCE FRAMES (video screenshots) for product identity. The Joyun brandbook rules below provide the complete style direction.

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
- Every concept uses a different localized copy-safe region: upper-left, upper-right, left-middle, right-middle or top-center.
- Only that specified copy region must stay clear. Use every other part of the square for the model, products and props.
- The complete head, hair, hands and product must remain inside the canvas with breathing room. Never crop the crown of the head when open space is available.

JOYUN BRANDBOOK SYSTEM (AUTHORITATIVE):
- Write every headline as a short setup phrase plus a punchy 1-2 word hero hook.
- Put the most memorable benefit, product descriptor, or campaign phrase in "emphasis" and copy it exactly from the headline.
- Use Bricolage Grotesque only for headlines, Montserrat Medium (500) for subheads/support lines, and Montserrat Regular (400) for body copy. Do not propose other typefaces or decorative outlines.
- Match the brandbook hierarchy: headline 120pt, subhead 90pt and body 30pt at the 1920 x 1080 reference scale. The app scales this proportionally for square statics.
- Use Joyun core colors: Periwinkle #D072F7, Superglow #FDF179, Dark Mauve #4E2769, white and black.
- Approved supporting colors are Cloud Dew #B3DFFF, Herbal Haze #BFE0B1, Sunset Glow #FCCA92, Golden Cream #FCF2BD, Blush Nectar #FFB6D4, Mauve Mist #D5BDF9, Calming Mint #C1E5D8 and Petal Milk #F0CCEF.
- Art direction is softly iridescent, textural, airy and luminous, with glossy reflections, transparent lab glass, bubbles, foam and botanical ingredients used only below the text-safe zone.
- Keep the emphasis visually useful: concrete, catchy, and never filler words such as "the", "your", "for", or "and".
- Derive productTextColors from the actual package only when they belong to the Joyun packaging or brand palette; otherwise use Dark Mauve #4E2769, Periwinkle #D072F7 and white #FFFFFF.

Output ONLY the following JSON object. No markdown, no prose, no explanation. Begin with { and end with }.

{
  "brand": "exact brand name (check tube & end card)",
  "product": "exact product title (e.g. Centella HydraBright Whipped Cleanser)",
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
    {"id":"model","name":"Model hero","headline":"","emphasis":"","support":"","price":"","cta":"SHOP NOW","composition":"Top-right headline; model on left with complete uncropped head and hair, product in lower-right."},
    {"id":"texture","name":"Texture proof","headline":"","emphasis":"","support":"","price":"","cta":"SHOP NOW","composition":"Top-left headline; macro texture swirl and open jar on right, model on lower-left with full head visible."},
    {"id":"ingredient","name":"Ingredient world","headline":"","emphasis":"","support":"","price":"","cta":"SHOP NOW","composition":"Top-right headline; model on left with full head visible, ingredients and products on center-right."},
    {"id":"offer","name":"Promo poster","headline":"","emphasis":"","support":"","price":"","cta":"SHOP NOW","composition":"Top-center headline; centered model in midground with full uncropped head, products in lower-foreground."}
  ]
}

Fill in every empty string with accurate values derived from the frames and references. Keep headlines short (3 to 5 words max), with the strongest 1-2 words as the emphasis. Keep support lines short (5 to 8 words max). If price is not explicitly shown in frames, leave price as empty string "". Output ONLY JSON.`;

  const content = [{ type: 'input_text', text: prompt }];
  // All frames at high detail so labels, packaging, and end-cards can be read clearly
  frames.forEach(frame => content.push({ type: 'input_image', image_url: frame, detail: 'high' }));

  const payload = await openaiJson('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model: ANALYSIS_MODEL,
      input: [{ role: 'user', content }],
      max_output_tokens: 2800
    })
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

  // Ensure concepts array exists and has 5 entries
  if (!Array.isArray(result.concepts) || result.concepts.length < 5) {
    result.concepts = (result.concepts || []).concat([
      { id: 'lineup', name: 'Product lineup', headline: 'Your routine, fully upgraded', support: 'Five steps to cleaner, brighter skin', price: '', cta: 'SHOP NOW', composition: 'Studio pack-shot scene on gradient' },
      { id: 'model', name: 'Model hero', headline: 'Glow that speaks for itself', support: 'Editorial beauty for every routine', price: '', cta: 'SHOP NOW', composition: 'Model hero on gradient background' },
      { id: 'texture', name: 'Texture proof', headline: 'Feel the difference instantly', support: 'Rich texture, clean ingredients, real results', price: '', cta: 'SHOP NOW', composition: 'Macro texture + pack shot' },
      { id: 'ingredient', name: 'Ingredient world', headline: 'Powered by what works', support: 'Science-backed actives in every drop', price: '', cta: 'SHOP NOW', composition: 'Ingredient graphic world' },
      { id: 'offer', name: 'Promo poster', headline: 'Your best skin deal yet', support: 'Limited offer on the full routine', price: '', cta: 'SHOP NOW', composition: 'OOH poster with offer zone' }
    ].slice(result.concepts ? result.concepts.length : 0, 5));
  }

  return result;
}

async function generate(body) {
  const sourceFrames = Array.isArray(body.sourceFrames) ? body.sourceFrames.slice(0, 12) : [];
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
  const content = [
    { type: 'input_text', text: prompt },
    { type: 'input_text', text: 'PRIMARY PRODUCT REFERENCE — copy the front-facing packaging, label layout and product texture from this frame with maximum fidelity.' }
  ];
  const bestFrameIndex = Math.max(0, Math.min(sourceFrames.length - 1, Number(analysis.bestProductFrameIndex) || 0));
  content.push({ type: 'input_image', image_url: sourceFrames[bestFrameIndex], detail: 'high' });
  content.push({ type: 'input_text', text: 'ADDITIONAL SOURCE FRAMES — use these only to verify the same product, texture and person. Never blend different package views into invented labels.' });
  sourceFrames.forEach((image_url, index) => {
    if (index !== bestFrameIndex) content.push({ type: 'input_image', image_url, detail: 'high' });
  });
  const payload = await openaiJson('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model: ANALYSIS_MODEL,
      input: [{ role: 'user', content }],
      tools: [{ type: 'image_generation', model: IMAGE_MODEL, size: '1024x1024', quality: 'high' }]
    })
  });

  const imageCall = (payload.output || []).find(item => item.type === 'image_generation_call' && item.result);
  if (!imageCall) {
    throw Object.assign(new Error(extractOutputText(payload) || 'The image-generation tool returned no image.'), { status: 502 });
  }
  return { image: `data:image/png;base64,${imageCall.result}`, revisedPrompt: '' };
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
The application renders its own product-matched typography afterward. Do not render headlines, CTA, price, logo overlay, caption, watermark, or UI text into the image. Reference images guide only the requested change.`;
  const content = [
    { type: 'input_text', text: prompt },
    { type: 'input_text', text: 'TARGET CREATIVE — edit this image and preserve unrequested details.' },
    { type: 'input_image', image_url: image, detail: 'high' }
  ];
  if (references.length) content.push({ type: 'input_text', text: 'USER REFERENCE IMAGES — visual guidance for the requested edit only.' });
  references.forEach(image_url => content.push({ type: 'input_image', image_url, detail: 'high' }));
  const payload = await openaiJson('https://api.openai.com/v1/responses', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model: ANALYSIS_MODEL, input: [{ role: 'user', content }],
      tools: [{ type: 'image_generation', model: IMAGE_MODEL, size: '1024x1024', quality: 'high' }]
    })
  });
  const imageCall = (payload.output || []).find(item => item.type === 'image_generation_call' && item.result);
  if (!imageCall) throw Object.assign(new Error(extractOutputText(payload) || 'The image editor returned no image.'), { status: 502 });
  return { image: `data:image/png;base64,${imageCall.result}` };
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
        configured: Boolean(API_KEY), analysisModel: ANALYSIS_MODEL, imageModel: IMAGE_MODEL,
        chatConfigured: Boolean(GROQ_API_KEY), chatModel: GROQ_MODEL,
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
      return sendJson(res, 200, await groqChat(await readJson(req)));
    }
    if (req.method === 'POST' && req.url === '/api/edit-image') {
      return sendJson(res, 200, await editImage(await readJson(req)));
    }
    if (req.method === 'POST' && req.url === '/api/save-creative') {
      return sendJson(res, 200, saveCreative(await readJson(req)));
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
  console.log(API_KEY
    ? `OpenAI ready — analysis: ${ANALYSIS_MODEL}  image: ${IMAGE_MODEL}`
    : 'WARNING: OPENAI_API_KEY not set — analysis and generation are locked.');
});
