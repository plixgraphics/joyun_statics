import { GIFEncoder, quantize, applyPalette } from './vendor/gifenc.esm.js';

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const JOYUN_BRAND_SYSTEM = window.JOYUN_BRAND_SYSTEM;

const state = {
  configured: false,
  videoFile: null,
  videoUrl: '',
  frames: [],
  styleRefs: [],
  analysis: null,
  generated: [],
  editTarget: null,
  editAttachments: [],
  editMessages: [],
  editBusy: false,
  activeStep: 1
};

const el = {
  apiStatus: $('#apiStatus'),
  dropzone: $('#dropzone'),
  videoInput: $('#videoInput'),
  videoCard: $('#videoCard'),
  video: $('#video'),
  videoName: $('#videoName'),
  videoDetails: $('#videoDetails'),
  sourceHint: $('#sourceHint'),
  analyzeButton: $('#analyzeButton'),
  analysisLoader: $('#analysisLoader'),
  analysisResults: $('#analysisResults'),
  analysisProgress: $('#analysisProgress'),
  progressBar: $('#progressBar'),
  frameStrip: $('#frameStrip'),
  dnaGrid: $('#dnaGrid'),
  generationStatus: $('#generationStatus'),
  creativeGrid: $('#creativeGrid'),
  copilotTarget: $('#copilotTarget'),
  copilotPrompt: $('#copilotPrompt'),
  copilotFiles: $('#copilotFiles'),
  copilotAttachments: $('#copilotAttachments'),
  copilotThread: $('#copilotThread'),
  copilotSend: $('#copilotSend'),
  exportBar: $('#exportBar'),
  connectionCallout: $('#connectionCallout'),
  toast: $('#toast')
};

function toast(message) {
  el.toast.textContent = message;
  el.toast.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.toast.classList.remove('show'), 2800);
}

function switchStep(number) {
  state.activeStep = number;
  $$('.panel').forEach((panel, index) => panel.classList.toggle('active', index === number - 1));
  $$('.step').forEach((step, index) => step.classList.toggle('active', index <= number - 1));
  window.scrollTo({ top: Math.max(0, $('.workspace-shell').offsetTop - 92), behavior: 'smooth' });
}

async function loadAsDataUrl(url) {
  const response = await fetch(url);
  const blob = await response.blob();
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function initialize() {
  try {
    const [status, ref1, ref2, ref3] = await Promise.all([
      fetch('/api/status').then(r => r.json()),
      loadAsDataUrl('/assets/style-reference-1.jpeg'),
      loadAsDataUrl('/assets/style-reference-2.jpeg'),
      loadAsDataUrl('/assets/style-reference-3.jpeg').catch(() => null)
    ]);
    state.configured = Boolean(status.configured);
    state.styleRefs = [ref1, ref2, ref3].filter(Boolean);
    el.apiStatus.classList.add(state.configured ? 'ready' : 'demo');
    el.apiStatus.innerHTML = `<i></i>${state.configured ? 'Gemini connected' : 'Gemini required'}`;
    el.apiStatus.title = state.configured ? `${status.analysisModel} · ${status.imageModel} · Copilot: ${status.chatModel}` : 'Set GEMINI_API_KEY and restart to enable recomposition';
    el.connectionCallout.classList.toggle('hidden', state.configured);
    if (state.videoFile) el.analyzeButton.disabled = !state.configured;
    const autoRun = new URLSearchParams(location.search).get('autorun') === '1';
    if (autoRun && status.hasSourceVideo && state.configured) {
      await setServerVideo(status.sourceVideoName);
      await runAnalysis();
      if (state.analysis) await runGeneration();
    }
  } catch {
    el.apiStatus.classList.add('demo');
    el.apiStatus.innerHTML = '<i></i>Gemini required';
    el.connectionCallout.classList.remove('hidden');
  }
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds)) return 'Video ready';
  const minutes = Math.floor(seconds / 60);
  const remainder = Math.round(seconds % 60).toString().padStart(2, '0');
  return `${minutes}:${remainder} · Ready to sample`;
}

function setVideo(file) {
  if (!file || !file.type.startsWith('video/')) {
    toast('Please choose an MP4, MOV or WebM video.');
    return;
  }
  if (state.videoUrl.startsWith('blob:')) URL.revokeObjectURL(state.videoUrl);
  state.videoFile = file;
  state.videoUrl = URL.createObjectURL(file);
  state.frames = [];
  state.analysis = null;
  el.video.src = state.videoUrl;
  el.videoName.textContent = file.name;
  el.videoDetails.textContent = `${(file.size / 1024 / 1024).toFixed(1)} MB · Reading duration…`;
  el.video.onloadedmetadata = () => { el.videoDetails.textContent = formatDuration(el.video.duration); };
  el.dropzone.classList.add('hidden');
  el.videoCard.classList.remove('hidden');
  el.analyzeButton.disabled = !state.configured;
  el.sourceHint.textContent = state.configured ? 'Fourteen storyboard frames will be analyzed' : 'Connect Gemini to continue';
}

function setServerVideo(name) {
  if (state.videoUrl.startsWith('blob:')) URL.revokeObjectURL(state.videoUrl);
  state.videoFile = { name, type: 'video/mp4', runtime: true };
  state.videoUrl = '/api/source-video';
  state.frames = [];
  state.analysis = null;
  el.videoName.textContent = name || 'Runtime source video.mp4';
  el.videoDetails.textContent = 'Runtime source · Reading duration…';
  el.dropzone.classList.add('hidden');
  el.videoCard.classList.remove('hidden');
  el.analyzeButton.disabled = !state.configured;
  el.sourceHint.textContent = 'Fourteen storyboard frames will be analyzed';
  return new Promise((resolve, reject) => {
    const ready = () => { cleanup(); el.videoDetails.textContent = formatDuration(el.video.duration); resolve(); };
    const fail = () => { cleanup(); reject(new Error('Could not load the mounted source video.')); };
    const cleanup = () => { el.video.removeEventListener('loadedmetadata', ready); el.video.removeEventListener('error', fail); };
    el.video.addEventListener('loadedmetadata', ready, { once: true });
    el.video.addEventListener('error', fail, { once: true });
    el.video.src = state.videoUrl;
    el.video.load();
  });
}

function clearVideo() {
  if (state.videoUrl.startsWith('blob:')) URL.revokeObjectURL(state.videoUrl);
  state.videoFile = null;
  state.videoUrl = '';
  state.frames = [];
  el.video.removeAttribute('src');
  el.video.load();
  el.videoInput.value = '';
  el.dropzone.classList.remove('hidden');
  el.videoCard.classList.add('hidden');
  el.analyzeButton.disabled = true;
  el.sourceHint.textContent = 'Add a video to continue';
}

function seekVideo(video, time) {
  return new Promise((resolve, reject) => {
    const done = () => { cleanup(); resolve(); };
    const fail = () => { cleanup(); reject(new Error('Could not decode this video frame.')); };
    const cleanup = () => {
      video.removeEventListener('seeked', done);
      video.removeEventListener('error', fail);
    };
    video.addEventListener('seeked', done, { once: true });
    video.addEventListener('error', fail, { once: true });
    video.currentTime = Math.min(Math.max(time, 0), Math.max(video.duration - .04, 0));
  });
}

async function extractFrames() {
  const video = el.video;
  if (video.readyState < 1) await new Promise(resolve => video.addEventListener('loadedmetadata', resolve, { once: true }));
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  // High resolution extraction so packaging text, logos, and cap details are crisp
  const maxDim = 1280;
  const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale));

  const d = Math.max(video.duration || 10, 2);

  // Chronological storyboard sampling. Dense opening frames preserve packaging,
  // while uniform coverage catches later actions such as dispensing, scooping,
  // applying boba cream to the face, blending, and the final skin result.
  const rawSampleTimes = [
    Math.min(.55, d * .035),
    Math.min(1.25, d * .075),
    Math.min(2.15, d * .12),
    d * .18,
    d * .26,
    d * .34,
    d * .42,
    d * .50,
    d * .58,
    d * .66,
    d * .74,
    d * .82,
    d * .90,
    Math.max(d - .45, d * .97)
  ];
  const sampleTimes = rawSampleTimes
    .map(time => Math.min(Math.max(time, 0), Math.max(d - .04, 0)))
    .filter((time, index, values) => index === 0 || Math.abs(time - values[index - 1]) > .08);

  const frames = [];
  for (let i = 0; i < sampleTimes.length; i++) {
    el.analysisProgress.textContent = `Analyzing high-res frame ${i + 1} of ${sampleTimes.length}…`;
    el.progressBar.style.width = `${10 + (i / sampleTimes.length) * 55}%`;
    await seekVideo(video, sampleTimes[i]);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    frames.push(canvas.toDataURL('image/jpeg', 0.92));
  }
  video.currentTime = 0;
  return frames;
}

const demoAnalysis = {
  brand: 'Joyun',
  product: 'Joyun skincare treatment',
  packaging: 'Keep the exact container silhouette, pink Joyun wordmark, label hierarchy, cap and product color visible in source frames.',
  labelText: { brandWordmark: 'joyun', productName: '', ingredientLine: '', benefitLine: '', netContent: '' },
  textureDetails: 'Preserve the exact formula texture, translucency, viscosity and visible particles from the clearest source frame.',
  bestProductFrameIndex: 0,
  model: 'Preserve the same featured model, styling, skin tone, hair, wardrobe and product-holding gesture from the source video.',
  palette: ['#D072F7', '#FDF179', '#4E2769', '#B3DFFF', '#BFE0B1', '#FFB6D4', '#D5BDF9', '#C1E5D8'],
  gradient: ['#C289F8', '#F1B0CA'],
  productTextColors: { primary: '#4E2769', accent: '#D072F7', outline: '#FFFFFF' },
  fontDirection: 'Bricolage Grotesque headline; Montserrat Medium subhead; Montserrat Regular body copy. Clean, unoutlined brandbook hierarchy.',
  brandSystem: JOYUN_BRAND_SYSTEM,
  videoSummary: 'Understand the full chronological product story before creating concepts.',
  observedActions: [],
  applicationFrameIndices: [],
  applicationDetails: '',
  sourceOverlaysToRemove: ['all burned-in subtitles', 'social video UI', 'watermarks and progress bars'],
  cleanAssetPlan: { model: 'same featured model', products: 'front-facing clean pack shots', props: 'only reusable non-text props' },
  observedClaims: ['Product-led skincare routine', 'Playful, youthful beauty positioning'],
  visualMotifs: ['glossy flower sticker', 'soft sparkle', 'rounded offer pill'],
  concepts: [
    { id: 'lineup', name: 'Product lineup', headline: 'The full routine, looking iconic', support: 'A clean studio lineup built from source products', price: '', cta: 'SHOP NOW', composition: 'fully recomposed product lineup with mascot or prop and benefit callouts' },
    { id: 'model', name: 'Application moment', headline: 'Boba burst, skin first', support: 'The observed application gesture, reimagined', price: '', cta: 'SHOP NOW', sourceMoment: 'Model applying the product to her face', referenceFrameIndices: [], composition: 'Same model actively applying the observed product to her cheek; protected upper-right copy zone.' },
    { id: 'texture', name: 'Application close-up', headline: 'Press in the bounce', support: 'Boba cream application in a macro beauty shot', price: '', cta: 'SHOP NOW', sourceMoment: 'Macro application of the observed formula', referenceFrameIndices: [], composition: 'Protected plain-gradient upper-left copy zone; macro cheek application and exact product texture on right.' },
    { id: 'ingredient', name: 'Ingredient world', headline: 'Powered by the good stuff', support: 'A graphic ingredient world with polished callouts', price: '', cta: 'SHOP NOW', composition: 'product pedestal with ingredient-inspired glossy motifs' },
    { id: 'offer', name: 'Promo poster', headline: 'Meet your next skincare favorite', support: 'An editorial campaign poster with bold offer space', price: '', cta: 'SHOP NOW', composition: 'Protected plain-gradient upper-left copy zone; model on right; products lower-right or along bottom.' }
  ]
};

async function postJson(url, body) {
  const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || 'Request failed.');
  return payload;
}

async function runAnalysis() {
  if (!state.videoFile) return;
  if (!state.configured) {
    toast('Connect Gemini first—screenshot fallback has been disabled.');
    el.connectionCallout.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }
  switchStep(2);
  el.analysisLoader.classList.remove('hidden');
  el.analysisResults.classList.add('hidden');
  el.progressBar.style.width = '5%';
  try {
    state.frames = await extractFrames();
    el.analysisProgress.textContent = state.configured ? 'Understanding the video story, actions and product use…' : 'Building demo creative directions…';
    el.progressBar.style.width = '70%';
    state.analysis = await postJson('/api/analyze', { frames: state.frames, styleRefs: state.styleRefs });
    el.progressBar.style.width = '100%';
    await new Promise(resolve => setTimeout(resolve, 350));
    renderAnalysis();
  } catch (error) {
    console.error(error);
    state.analysis = null;
    switchStep(1);
    toast(error.message);
  }
}

function escapeHtml(value = '') {
  return String(value).replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[char]);
}

function renderAnalysis() {
  el.analysisLoader.classList.add('hidden');
  el.analysisResults.classList.remove('hidden');
  el.frameStrip.innerHTML = state.frames.map((frame, i) => `<img src="${frame}" alt="Sampled video frame ${i + 1}">`).join('');
  const a = state.analysis;
  const claims = (a.observedClaims || []).join(' · ') || 'No claims detected—keep copy product-led.';
  const cleanup = (a.sourceOverlaysToRemove || []).join(' · ') || 'All source captions, subtitles and social-video UI.';
  const actions = (a.observedActions || []).map(action => action.action).filter(Boolean).join(' · ')
    || 'No distinct product-use action detected.';
  el.dnaGrid.innerHTML = `
    <article class="dna-card"><span>BRAND + PRODUCT</span><h3>${escapeHtml(a.brand)} · ${escapeHtml(a.product)}</h3><p>${escapeHtml(a.packaging)}</p></article>
    <article class="dna-card"><span>VIDEO STORY</span><h3>Context understood</h3><p>${escapeHtml(a.videoSummary || 'Product reveal, demonstration and result are analyzed chronologically.')}</p></article>
    <article class="dna-card"><span>OBSERVED ACTIONS</span><h3>Application-led concepts</h3><p>${escapeHtml(actions)}</p></article>
    <article class="dna-card"><span>TALENT CONTINUITY</span><h3>Keep the same model</h3><p>${escapeHtml(a.model)}</p></article>
    <article class="dna-card"><span>CLAIM GUARDRAILS</span><h3>Observed only</h3><p>${escapeHtml(claims)}</p></article>
    <article class="dna-card"><span>SOURCE CLEANUP</span><h3>Captions removed</h3><p>${escapeHtml(cleanup)}</p></article>
    <article class="dna-card"><span>VISUAL SYSTEM</span><h3>${escapeHtml(a.fontDirection)}</h3><div class="swatches">${(a.palette || []).map(color => `<i style="background:${escapeHtml(color)}" title="${escapeHtml(color)}"></i>`).join('')}</div></article>
    <article class="dna-card"><span>CAMPAIGN PLAN</span><h3>Five creative angles</h3><p>${(a.concepts || []).map(c => escapeHtml(c.name)).join(' · ')}</p></article>`;
}

const placements = [
  { copy: 'copy-left', align: 'left', x: .06, y: .055, width: .52, height: .32, cta: '', badge: 'badge-right' },
  { copy: 'copy-right', align: 'right', x: .52, y: .055, width: .48, height: .32, cta: 'right', badge: 'badge-left' },
  { copy: 'copy-left', align: 'left', x: .06, y: .06, width: .50, height: .32, cta: 'right', badge: 'badge-right' },
  { copy: 'copy-right', align: 'right', x: .52, y: .06, width: .48, height: .32, cta: '', badge: 'badge-left' },
  { copy: 'copy-left', align: 'left', x: .06, y: .055, width: .46, height: .30, cta: 'right', badge: 'badge-right' }
];

const motionPresets = [
  { id: 'held-product', label: 'Held product micro-jiggle' },
  { id: 'application', label: 'Head tilt + application' },
  { id: 'texture', label: 'Boba texture pulse' },
  { id: 'ingredients', label: 'Floating ingredients' },
  { id: 'portrait', label: 'Portrait tilt + copy shine' }
];

// Joyun brandbook typography: Bricolage Grotesque for headlines, Montserrat
// Medium for support/subheads and Montserrat Regular for body copy.
const typeTreatments = [
  { className: 'type-joyun-hero', family: 'Bricolage Grotesque', weight: 700, leadSize: 44, focusSize: 104, uppercase: false },
  { className: 'type-joyun-soft', family: 'Bricolage Grotesque', weight: 700, leadSize: 42, focusSize: 108, uppercase: false },
  { className: 'type-joyun-hero', family: 'Bricolage Grotesque', weight: 700, leadSize: 42, focusSize: 100, uppercase: false },
  { className: 'type-joyun-soft', family: 'Bricolage Grotesque', weight: 700, leadSize: 40, focusSize: 98, uppercase: false },
  { className: 'type-joyun-hero', family: 'Bricolage Grotesque', weight: 700, leadSize: 42, focusSize: 102, uppercase: false }
];

function getBrandGradient(index = 0) {
  const gradients = state.analysis?.brandSystem?.gradients || JOYUN_BRAND_SYSTEM.gradients;
  const map = [0, 1, 2, 4, 5];
  return gradients[map[index % map.length] % gradients.length] || gradients[0];
}

function validHex(value) {
  return /^#[0-9a-f]{6}$/i.test(String(value || '').trim());
}

function colorLuminance(hex) {
  const value = hex.slice(1);
  const channels = [0, 2, 4].map(offset => parseInt(value.slice(offset, offset + 2), 16) / 255);
  return channels.reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
}

function getProductTextColors(index = 0) {
  const specified = state.analysis?.productTextColors || {};
  const palette = (state.analysis?.palette || []).filter(validHex);
  const darkPalette = [...palette].sort((a, b) => colorLuminance(a) - colorLuminance(b));
  const brightPalette = [...palette].sort((a, b) => colorLuminance(b) - colorLuminance(a));
  const primary = validHex(specified.primary) ? specified.primary : (darkPalette[0] || '#4E2769');
  const accent = validHex(specified.accent) ? specified.accent : (brightPalette.find(color => colorLuminance(color) > .55) || '#D072F7');
  const outline = validHex(specified.outline) ? specified.outline : '#FFFFFF';
  const variants = [
    { primary, accent, outline },
    { primary, accent, outline },
    { primary, accent: primary, outline },
    { primary, accent, outline },
    { primary, accent: outline, outline: primary }
  ];
  return variants[index % variants.length];
}

function getHeadlineParts(concept = {}) {
  const headline = String(concept.headline || '').trim();
  if (!headline) return { lead: '', focus: '' };
  const requested = String(concept.emphasis || '').trim();
  if (requested) {
    const start = headline.toLocaleLowerCase().lastIndexOf(requested.toLocaleLowerCase());
    if (start >= 0) {
      return {
        lead: `${headline.slice(0, start)} ${headline.slice(start + requested.length)}`.replace(/\s+/g, ' ').trim(),
        focus: headline.slice(start, start + requested.length)
      };
    }
  }
  const words = headline.split(/\s+/);
  const focusCount = words.length >= 4 ? 2 : 1;
  return { lead: words.slice(0, -focusCount).join(' '), focus: words.slice(-focusCount).join(' ') };
}

function headlineMarkup(concept) {
  const parts = getHeadlineParts(concept);
  return `${parts.lead ? `<span class="headline-lead">${escapeHtml(parts.lead)}</span>` : ''}<span class="headline-focus">${escapeHtml(parts.focus)}</span>`;
}

function fitCreativeCopy(article) {
  const preview = article.querySelector('.creative-preview');
  const copy = article.querySelector('.creative-copy');
  const lead = copy?.querySelector('.headline-lead');
  const focus = copy?.querySelector('.headline-focus');
  const support = copy?.querySelector('p');
  if (!preview?.clientWidth || !copy || !focus) return;

  const width = preview.clientWidth;
  const placement = placements[Number(article.dataset.index || 0) % placements.length];
  const maxHeight = preview.clientHeight * placement.height;
  let leadSize = Math.min(34, width * .052);
  let focusSize = Math.min(72, width * .105);
  let supportSize = Math.min(16, width * .024);
  let scale = 1;

  for (let attempt = 0; attempt < 18; attempt += 1) {
    if (lead) lead.style.fontSize = `${Math.max(16, leadSize * scale)}px`;
    focus.style.fontSize = `${Math.max(34, focusSize * scale)}px`;
    if (support) support.style.fontSize = `${Math.max(11, supportSize * scale)}px`;
    const widest = Math.max(lead?.scrollWidth || 0, focus.scrollWidth, support?.scrollWidth || 0);
    if (copy.getBoundingClientRect().height <= maxHeight && widest <= copy.clientWidth + 1) break;
    scale *= .94;
  }
  copy.classList.toggle('copy-tight', scale < .82);
}

function scheduleCreativeCopyFit(article) {
  requestAnimationFrame(() => fitCreativeCopy(article));
  if (document.fonts?.ready) document.fonts.ready.then(() => fitCreativeCopy(article)).catch(() => {});
  if (window.ResizeObserver) {
    const observer = new ResizeObserver(() => fitCreativeCopy(article));
    observer.observe(article.querySelector('.creative-preview'));
  }
}

function formatPrice(val) {
  if (!val) return '';
  const s = String(val).trim();
  if (/not shown|not visible|none|n\/a|unknown|tbd|free/i.test(s) && !/\$|₹|\d/.test(s)) return '';
  return s;
}

function createCreativeCard(concept, index) {
  const article = document.createElement('article');
  const treatment = typeTreatments[index % typeTreatments.length];
  const textColors = getProductTextColors(index);
  const brandGradient = getBrandGradient(index);
  const position = placements[index % placements.length];
  const motion = motionPresets[index % motionPresets.length];
  article.className = `creative-card ${treatment.className} motion-${motion.id}`;
  article.style.setProperty('--product-primary', textColors.primary);
  article.style.setProperty('--product-accent', textColors.accent);
  article.style.setProperty('--product-outline', textColors.outline);
  article.style.setProperty('--gradient-start', brandGradient.from);
  article.style.setProperty('--gradient-end', brandGradient.to);
  article.style.setProperty('--copy-x', `${position.x * 100}%`);
  article.style.setProperty('--copy-y', `${position.y * 100}%`);
  article.style.setProperty('--copy-width', `${position.width * 100}%`);
  article.style.setProperty('--copy-height', `${position.height * 100}%`);
  article.dataset.index = index;
  const placeholder = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="${brandGradient.from}"/><stop offset="1" stop-color="${brandGradient.to}"/></linearGradient></defs><rect width="1024" height="1024" fill="url(#g)"/><circle cx="760" cy="400" r="230" fill="#fff" opacity=".17"/><rect x="110" y="650" width="800" height="140" rx="70" fill="#fff" opacity=".13"/></svg>`)}`;
  state.generated[index] = {
    image: '', concept: { ...concept }, ready: false,
    outputMode: 'gif', aspectRatio: '1:1',
    gifBlobs: {}, gifUrls: {}, motion: motion.id, motionPlan: null
  };
  const priceDisplay = formatPrice(concept.price);
  article.innerHTML = `
    <div class="creative-preview loading">
      <img src="${placeholder}" alt="${escapeHtml(concept.name)} visual">
      <span class="recomposed-badge ${position.badge}">AI RECOMPOSED</span>
      <div class="creative-copy ${position.copy}"><h3>${headlineMarkup(concept)}</h3><p>${escapeHtml(concept.support)}</p></div>
      <div class="cta-pill ${position.cta}">${priceDisplay ? `<span>${escapeHtml(priceDisplay)}</span>` : ''}<b>${escapeHtml(concept.cta || 'SHOP NOW')}</b></div>
    </div>
    <div class="creative-body">
      <header>
        <strong>${escapeHtml(concept.name)}<small data-motion-label>${escapeHtml(motion.label)}</small></strong>
        <div class="card-actions">
          <div class="output-toggle" role="group" aria-label="Output type">
            <button type="button" data-output-mode="image">Image</button>
            <button type="button" data-output-mode="gif" class="active">GIF</button>
          </div>
          <button type="button" class="ai-edit-button" data-action="edit" title="Edit with AI"><span>✦</span> Edit with AI</button>
          <button type="button" data-action="retry" title="Regenerate">↻</button>
          <div class="download-control">
            <select data-aspect-ratio aria-label="Download aspect ratio" title="Download aspect ratio">
              <option value="1:1">1:1</option>
              <option value="9:16">9:16</option>
              <option value="16:9">16:9</option>
            </select>
            <button type="button" data-action="download" title="Download GIF" disabled>↓</button>
          </div>
        </div>
      </header>
      <input aria-label="Headline" value="${escapeHtml(concept.headline)}" maxlength="48">
    </div>`;
  const input = article.querySelector('input');
  input.addEventListener('input', () => {
    const item = state.generated[index];
    item.concept.headline = input.value;
    clearGifCache(item);
    article.querySelector('.creative-copy h3').innerHTML = headlineMarkup(item.concept);
    fitCreativeCopy(article);
    if (item.ready && item.outputMode === 'gif') {
      const preview = article.querySelector('.creative-preview');
      preview.classList.remove('animated-ready');
      preview.querySelector('img').src = item.image;
      clearTimeout(item.copyEncodeTimer);
      item.copyEncodeTimer = setTimeout(() => setOutputMode(index, 'gif'), 450);
    }
  });
  article.querySelector('[data-action="edit"]').addEventListener('click', () => selectEditTarget(index));
  article.querySelector('[data-action="retry"]').addEventListener('click', () => generateOne(index, article, true));
  article.querySelector('[data-action="download"]').addEventListener('click', () => downloadCreative(index));
  article.querySelectorAll('[data-output-mode]').forEach(button => button.addEventListener('click', () => setOutputMode(index, button.dataset.outputMode)));
  article.querySelector('[data-aspect-ratio]').addEventListener('change', event => {
    state.generated[index].aspectRatio = event.target.value;
  });
  scheduleCreativeCopyFit(article);
  return article;
}

function refreshCopilot() {
  const item = Number.isInteger(state.editTarget) ? state.generated[state.editTarget] : null;
  el.copilotTarget.classList.toggle('empty', !item);
  el.copilotTarget.querySelector('b').textContent = item ? `@${item.concept.name}` : 'Tag an image';
  $$('.creative-card').forEach((card, index) => card.classList.toggle('edit-selected', index === state.editTarget));
  el.copilotAttachments.classList.toggle('hidden', !state.editAttachments.length);
  el.copilotAttachments.innerHTML = state.editAttachments.map((file, index) => `
    <div class="attachment-chip"><img src="${file.dataUrl}" alt=""><span>${escapeHtml(file.name)}</span><button type="button" data-remove-attachment="${index}" aria-label="Remove ${escapeHtml(file.name)}">×</button></div>`).join('');
  el.copilotAttachments.querySelectorAll('[data-remove-attachment]').forEach(button => button.addEventListener('click', () => {
    state.editAttachments.splice(Number(button.dataset.removeAttachment), 1);
    refreshCopilot();
  }));
  el.copilotSend.disabled = state.editBusy || !item?.ready || !el.copilotPrompt.value.trim();
}

function selectEditTarget(index) {
  if (!state.generated[index]?.ready) return toast('Wait for this creative to finish generating.');
  state.editTarget = index;
  refreshCopilot();
  $('#creativeCopilot').scrollIntoView({ behavior: 'smooth', block: 'center' });
  setTimeout(() => el.copilotPrompt.focus(), 350);
}

function addCopilotMessage(role, html) {
  const message = document.createElement('div');
  message.className = `copilot-message ${role}`;
  message.innerHTML = role === 'assistant' ? `<span>✦</span><p>${html}</p>` : `<p>${html}</p>`;
  el.copilotThread.append(message);
  el.copilotThread.scrollTop = el.copilotThread.scrollHeight;
  return message;
}

async function fileToDataUrl(file) {
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function addReferenceFiles(files) {
  const available = Math.max(0, 3 - state.editAttachments.length);
  const selected = [...files].filter(file => file.type.startsWith('image/')).slice(0, available);
  if (!selected.length) return toast(available ? 'Choose a PNG, JPG or WebP image.' : 'You can add up to 3 references.');
  for (const file of selected) {
    if (file.size > 8 * 1024 * 1024) { toast(`${file.name} is larger than 8 MB.`); continue; }
    state.editAttachments.push({ name: file.name, dataUrl: await fileToDataUrl(file) });
  }
  el.copilotFiles.value = '';
  refreshCopilot();
}

async function applyCopilotEdit() {
  const index = state.editTarget;
  const item = state.generated[index];
  const instruction = el.copilotPrompt.value.trim();
  if (!item?.ready || !instruction || state.editBusy) return;
  state.editBusy = true;
  refreshCopilot();
  const card = $(`.creative-card[data-index="${index}"]`);
  const preview = card.querySelector('.creative-preview');
  addCopilotMessage('user', `<b>@${escapeHtml(item.concept.name)}</b> ${escapeHtml(instruction)}${state.editAttachments.length ? `<small>${state.editAttachments.length} reference${state.editAttachments.length > 1 ? 's' : ''} attached</small>` : ''}`);
  const pending = addCopilotMessage('assistant', `<span class="typing">Thinking with Gemini<i></i><i></i><i></i></span>`);
  try {
    const chat = await postJson('/api/chat', {
      instruction, history: state.editMessages, referenceCount: state.editAttachments.length,
      concept: item.concept, analysis: state.analysis
    });
    state.editMessages.push({ role: 'user', content: instruction }, { role: 'assistant', content: chat.reply });
    if (state.editMessages.length > 12) state.editMessages = state.editMessages.slice(-12);
    if (chat.action !== 'edit') {
      pending.querySelector('p').textContent = chat.reply;
      el.copilotPrompt.value = '';
      return;
    }
    pending.querySelector('p').innerHTML = `<span class="typing">${escapeHtml(chat.reply)}<i></i><i></i><i></i></span>`;
    preview.classList.add('editing');
    const result = await postJson('/api/edit-image', {
      image: item.image, instruction: chat.editInstruction || instruction,
      references: state.editAttachments.map(file => file.dataUrl), concept: item.concept, analysis: state.analysis
    });
    item.image = result.image;
    item.motionPlan = result.motionPlan || item.motionPlan;
    const motionLabel = card.querySelector('[data-motion-label]');
    if (motionLabel && item.motionPlan?.label) motionLabel.textContent = item.motionPlan.label;
    clearGifCache(item);
    card.querySelector('.creative-preview img').src = result.image;
    preview.classList.remove('animated-ready');
    pending.querySelector('p').innerHTML = `Done — I updated <b>${escapeHtml(item.concept.name)}</b>. The product-matched typography remains editable and unchanged.`;
    try {
      if (item.outputMode === 'image') {
        await prepareCreativeImage(index, true, '1:1');
      } else {
        preview.classList.add('encoding');
        card.querySelector('.creative-preview img').src = await prepareCreativeGif(index, true, '1:1');
        preview.classList.add('animated-ready');
      }
    } catch (saveError) { console.error('Could not save edited creative', saveError); }
    el.copilotPrompt.value = '';
    state.editAttachments = [];
    toast('Creative updated');
  } catch (error) {
    pending.querySelector('p').textContent = `I couldn't complete that request: ${error.message}`;
    toast(error.message);
  } finally {
    state.editBusy = false;
    preview.classList.remove('editing', 'encoding');
    refreshCopilot();
  }
}

async function runGeneration() {
  if (!state.configured) {
    toast('Gemini is required for element recomposition.');
    switchStep(1);
    return;
  }
  switchStep(3);
  const concepts = (state.analysis?.concepts || demoAnalysis.concepts).slice(0, 5);
  while (concepts.length < 5) concepts.push({ ...demoAnalysis.concepts[concepts.length] });
  clearAllGifCaches();
  state.generated = [];
  state.editTarget = null;
  state.editAttachments = [];
  state.editMessages = [];
  el.creativeGrid.innerHTML = '';
  el.exportBar.classList.add('hidden');
  concepts.forEach((concept, index) => el.creativeGrid.append(createCreativeCard(concept, index)));
  await generateAll();
}

async function generateAll() {
  const cards = $$('.creative-card');
  let complete = 0;
  const update = () => {
    el.generationStatus.querySelector('span').textContent = `${complete} / 5`;
    el.generationStatus.querySelector('i').style.width = `${complete * 20}%`;
    el.generationStatus.querySelector('p').textContent = complete < 5 ? 'Preserving product and model continuity…' : 'Creative set complete';
  };
  update();
  for (let i = 0; i < cards.length; i++) {
    await generateOne(i, cards[i], false);
    complete++;
    update();
  }
  el.exportBar.classList.remove('hidden');
}

async function generateOne(index, card, manual) {
  const preview = card.querySelector('.creative-preview');
  clearGifCache(state.generated[index]);
  preview.classList.add('loading');
  preview.classList.remove('failed', 'animated-ready');
  try {
    // Send ALL frames so the model has the best chance of finding the product
    const selectedFrames = state.frames.filter(Boolean);
    const result = await postJson('/api/generate', {
      sourceFrames: selectedFrames,
      styleRefs: state.styleRefs,
      concept: state.generated[index].concept,
      analysis: state.analysis
    });
    state.generated[index].image = result.image;
    state.generated[index].motionPlan = result.motionPlan || null;
    state.generated[index].ready = true;
    const motionLabel = card.querySelector('[data-motion-label]');
    if (motionLabel && result.motionPlan?.label) motionLabel.textContent = result.motionPlan.label;
    card.querySelector('.creative-preview img').src = result.image;
    if (state.generated[index].outputMode === 'image') {
      await prepareCreativeImage(index, true, '1:1');
    } else {
      preview.classList.add('encoding');
      card.querySelector('.creative-preview img').src = await prepareCreativeGif(index, true, '1:1');
      preview.classList.add('animated-ready');
    }
    card.querySelector('[data-action="download"]').disabled = false;
  } catch (error) {
    console.error(error);
    preview.classList.add('failed');
    state.generated[index].ready = false;
    card.querySelector('[data-action="download"]').disabled = true;
    toast(`Creative ${index + 1}: ${error.message}`);
  } finally {
    preview.classList.remove('loading', 'encoding');
  }
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = src;
  });
}

function drawCover(ctx, image, width, height) {
  const scale = Math.max(width / image.width, height / image.height);
  const w = image.width * scale;
  const h = image.height * scale;
  ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
}

function wrapText(ctx, text, x, y, maxWidth, lineHeight, align = 'left') {
  const words = text.split(/\s+/);
  const lines = [];
  let line = '';
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) { lines.push(line); line = word; }
    else line = test;
  }
  if (line) lines.push(line);
  lines.slice(0, 4).forEach((value, i) => ctx.fillText(value, x, y + i * lineHeight));
  return lines.slice(0, 4).length * lineHeight;
}

async function ensureBrandFonts() {
  if (!document.fonts) return;
  await Promise.all([
    document.fonts.load('700 100px "Bricolage Grotesque"'),
    document.fonts.load('500 24px Montserrat'),
    document.fonts.load('400 24px Montserrat')
  ]).catch(() => {});
  await document.fonts.ready.catch(() => {});
}

async function composeCreative(index) {
  const item = state.generated[index];
  if (!item?.ready || !item.image) {
    throw new Error('Generate this recomposed creative before exporting.');
  }
  const concept = item.concept;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1080;
  const ctx = canvas.getContext('2d');
  await ensureBrandFonts();
  const brandGradient = getBrandGradient(index);

  // Base background gradient
  const gradient = ctx.createLinearGradient(0, 0, 1080, 1080);
  gradient.addColorStop(0, brandGradient.from);
  gradient.addColorStop(1, brandGradient.to);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 1080, 1080);

  // Render generated visual
  try { drawCover(ctx, await loadImage(item.image), 1080, 1080); } catch { }

  const position = placements[index % placements.length];
  let anchorX, y, zoneWidth;
  if (position.align === 'right') {
    anchorX = 1015;
    y = 60;
    zoneWidth = 520;
  } else if (position.align === 'center') {
    anchorX = 540;
    y = 52;
    zoneWidth = 900;
  } else {
    anchorX = 65;
    y = 60;
    zoneWidth = 560;
  }

  ctx.textAlign = position.align;
  ctx.textBaseline = 'top';

  // Poster typography: a smaller setup phrase and an oversized hero hook.
  const treatment = typeTreatments[index % typeTreatments.length];
  const textColors = getProductTextColors(index);
  const parts = getHeadlineParts(concept);
  const transformCopy = value => treatment.uppercase ? value.toLocaleUpperCase() : value;
  const fitFont = (text, startSize, minSize, maxWidth) => {
    let size = startSize;
    do {
      ctx.font = `${treatment.weight} ${size}px "${treatment.family}", Arial, sans-serif`;
      if (ctx.measureText(text).width <= maxWidth) return size;
      size -= 2;
    } while (size > minSize);
    return minSize;
  };
  ctx.lineJoin = 'round';
  let copyCursor = y;
  if (parts.lead) {
    const lead = transformCopy(parts.lead);
    const leadSize = fitFont(lead, treatment.leadSize, 24, zoneWidth);
    ctx.font = `${treatment.weight} ${leadSize}px "${treatment.family}", Arial, sans-serif`;
    ctx.fillStyle = textColors.primary;
    ctx.fillText(lead, anchorX, copyCursor);
    copyCursor += leadSize * 1.02;
  }
  const focus = transformCopy(parts.focus);
  const focusSize = fitFont(focus, treatment.focusSize, 38, zoneWidth);
  ctx.font = `${treatment.weight} ${focusSize}px "${treatment.family}", Arial, sans-serif`;
  ctx.fillStyle = textColors.accent;
  ctx.fillText(focus, anchorX, copyCursor);
  copyCursor += focusSize * .98;
  const copyHeight = copyCursor - y;

  // Support line (compact, high-contrast)
  if (concept.support) {
    let supportSize = 23;
    do {
      ctx.font = `500 ${supportSize}px Montserrat, Arial, sans-serif`;
      if (ctx.measureText(concept.support).width <= zoneWidth - 36) break;
      supportSize--;
    } while (supportSize > 16);
    const supportWidth = ctx.measureText(concept.support).width;
    const supportY = y + copyHeight + 10;
    const supportX = position.align === 'right' ? anchorX - supportWidth - 36 : position.align === 'center' ? anchorX - (supportWidth + 36) / 2 : anchorX;
    ctx.fillStyle = textColors.accent;
    ctx.beginPath();
    ctx.roundRect(supportX, supportY, supportWidth + 36, supportSize + 18, (supportSize + 18) / 2);
    ctx.fill();
    ctx.strokeStyle = textColors.primary;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = textColors.primary;
    ctx.textAlign = 'left';
    ctx.fillText(concept.support, supportX + 18, supportY + 8);
  }

  // CTA Pill at bottom edge
  const priceDisplay = formatPrice(concept.price);
  const cta = concept.cta || 'SHOP NOW';
  ctx.font = '400 24px Montserrat, Arial, sans-serif';
  const ctaWidth = ctx.measureText(cta).width + 60;
  const priceWidth = priceDisplay ? ctx.measureText(priceDisplay).width + 50 : 0;
  const total = ctaWidth + priceWidth;
  const pillX = position.cta.includes('right') ? 1010 - total : position.cta.includes('center') ? (1080 - total) / 2 : 65;
  const pillY = 960;

  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.roundRect(pillX, pillY, total, 64, 32);
  ctx.fill();

  if (priceDisplay) {
    ctx.fillStyle = textColors.primary;
    ctx.fillText(priceDisplay, pillX + 24, pillY + 18);
  }

  ctx.fillStyle = textColors.primary;
  ctx.beginPath();
  ctx.roundRect(pillX + priceWidth, pillY, ctaWidth, 64, 32);
  ctx.fill();
  ctx.fillStyle = textColors.outline;
  ctx.fillText(cta, pillX + priceWidth + 30, pillY + 18);

  return canvas.toDataURL('image/png');
}

function clearGifCache(item) {
  if (!item) return;
  Object.values(item.gifUrls || {}).forEach(url => URL.revokeObjectURL(url));
  if (item.gifUrl) URL.revokeObjectURL(item.gifUrl);
  item.gifBlobs = {};
  item.gifUrls = {};
  item.gifBlob = null;
  item.gifUrl = '';
}

function clearAllGifCaches() {
  state.generated.forEach(clearGifCache);
}

function getAspectDimensions(ratio, squareSize = 720) {
  if (ratio === '9:16') return { width: Math.round(squareSize * 9 / 16), height: squareSize };
  if (ratio === '16:9') return { width: squareSize, height: Math.round(squareSize * 9 / 16) };
  return { width: squareSize, height: squareSize };
}

async function composeAspectCreative(index, ratio = '1:1') {
  const square = await loadImage(await composeCreative(index));
  const { width, height } = getAspectDimensions(ratio, 1920);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const brandGradient = getBrandGradient(index);
  const gradient = ctx.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, brandGradient.from);
  gradient.addColorStop(1, brandGradient.to);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
  const stageSize = Math.min(width, height);
  ctx.drawImage(square, (width - stageSize) / 2, (height - stageSize) / 2, stageSize, stageSize);
  return canvas.toDataURL('image/png');
}

async function encodeCreativeGif(index, ratio = '1:1') {
  const item = state.generated[index];
  if (!item?.ready || !item.image) throw new Error('Generate this animated creative before exporting.');
  await ensureBrandFonts();
  const sourceSize = 1080;
  const size = 720;
  const frameCount = 18;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const exportSize = ratio === '1:1' ? 720 : 960;
  const { width: outputWidth, height: outputHeight } = getAspectDimensions(ratio, exportSize);
  const outputCanvas = document.createElement('canvas');
  outputCanvas.width = outputWidth;
  outputCanvas.height = outputHeight;
  const outputCtx = outputCanvas.getContext('2d', { willReadFrequently: true });

  // Keep the AI visual and the branded typography on separate layers so each
  // motion preset can move the product/model without dragging the copy over it.
  const baseCanvas = document.createElement('canvas');
  baseCanvas.width = baseCanvas.height = sourceSize;
  const baseCtx = baseCanvas.getContext('2d', { willReadFrequently: true });
  const brandGradient = getBrandGradient(index);
  const baseGradient = baseCtx.createLinearGradient(0, 0, sourceSize, sourceSize);
  baseGradient.addColorStop(0, brandGradient.from);
  baseGradient.addColorStop(1, brandGradient.to);
  baseCtx.fillStyle = baseGradient;
  baseCtx.fillRect(0, 0, sourceSize, sourceSize);
  drawCover(baseCtx, await loadImage(item.image), sourceSize, sourceSize);

  const composedCanvas = document.createElement('canvas');
  composedCanvas.width = composedCanvas.height = sourceSize;
  const composedCtx = composedCanvas.getContext('2d', { willReadFrequently: true });
  composedCtx.drawImage(await loadImage(await composeCreative(index)), 0, 0, sourceSize, sourceSize);

  const basePixels = baseCtx.getImageData(0, 0, sourceSize, sourceSize);
  const composedPixels = composedCtx.getImageData(0, 0, sourceSize, sourceSize);
  const overlayPixels = new ImageData(sourceSize, sourceSize);
  for (let p = 0; p < composedPixels.data.length; p += 4) {
    const difference = Math.max(
      Math.abs(composedPixels.data[p] - basePixels.data[p]),
      Math.abs(composedPixels.data[p + 1] - basePixels.data[p + 1]),
      Math.abs(composedPixels.data[p + 2] - basePixels.data[p + 2])
    );
    if (difference > 5) {
      overlayPixels.data[p] = composedPixels.data[p];
      overlayPixels.data[p + 1] = composedPixels.data[p + 1];
      overlayPixels.data[p + 2] = composedPixels.data[p + 2];
      overlayPixels.data[p + 3] = Math.min(255, difference * 7);
    }
  }
  const overlayCanvas = document.createElement('canvas');
  overlayCanvas.width = overlayCanvas.height = sourceSize;
  overlayCanvas.getContext('2d').putImageData(overlayPixels, 0, 0);

  const shineCanvas = document.createElement('canvas');
  shineCanvas.width = shineCanvas.height = size;
  const shineCtx = shineCanvas.getContext('2d');
  const regionCanvas = document.createElement('canvas');
  regionCanvas.width = regionCanvas.height = size;
  const regionCtx = regionCanvas.getContext('2d');
  const fallbackRegions = [
    [{ role: 'product group', motion: 'jiggle', x: .08, y: .50, width: .44, height: .44, intensity: .55 }],
    [{ role: 'head', motion: 'tilt', x: .05, y: .08, width: .52, height: .58, intensity: .45 }, { role: 'application hand', motion: 'jiggle', x: .16, y: .22, width: .58, height: .42, intensity: .55 }],
    [{ role: 'texture', motion: 'pulse', x: .48, y: .28, width: .46, height: .54, intensity: .55 }],
    [{ role: 'floating product', motion: 'float', x: .55, y: .42, width: .38, height: .42, intensity: .5 }, { role: 'ingredients', motion: 'drift', x: .48, y: .20, width: .48, height: .66, intensity: .4 }],
    [{ role: 'head', motion: 'tilt', x: .48, y: .10, width: .46, height: .58, intensity: .4 }]
  ];
  const motionPlan = item.motionPlan?.regions?.length
    ? item.motionPlan
    : { scene: item.motion || 'element-motion', regions: fallbackRegions[index % fallbackRegions.length] };

  const drawMotionRegion = (region, progress, regionIndex) => {
    const x = Math.max(0, Math.min(1, Number(region.x) || 0)) * size;
    const y = Math.max(0, Math.min(1, Number(region.y) || 0)) * size;
    const width = Math.max(.08, Math.min(.7, Number(region.width) || .2)) * size;
    const height = Math.max(.08, Math.min(.7, Number(region.height) || .2)) * size;
    const centerX = x + width / 2;
    const centerY = y + height / 2;
    const intensity = Math.max(.2, Math.min(.8, Number(region.intensity) || .45));
    const loop = progress * Math.PI * 2;
    const phase = regionIndex * 1.7 + index * .53;
    let translateX = 0;
    let translateY = 0;
    let rotation = 0;
    let scale = 1;

    if (region.motion === 'tilt') {
      rotation = Math.sin(loop + phase) * .025 * intensity;
      translateY = Math.cos(loop + phase) * 1.4 * intensity;
    } else if (region.motion === 'jiggle') {
      translateX = Math.sin(loop * 2 + phase) * 5 * intensity;
      translateY = Math.cos(loop * 3 + phase) * 2.5 * intensity;
      rotation = Math.sin(loop * 2 + phase) * .014 * intensity;
    } else if (region.motion === 'pulse') {
      const pulse = Math.pow(Math.max(0, Math.sin(loop * 2 + phase)), 3);
      scale = 1 + pulse * .035 * intensity;
    } else if (region.motion === 'drift') {
      translateX = Math.sin(loop + phase) * 5 * intensity;
      translateY = Math.cos(loop * .8 + phase) * 5 * intensity;
    } else {
      translateY = Math.sin(loop + phase) * 7 * intensity;
      rotation = Math.sin(loop + phase) * .006 * intensity;
    }

    regionCtx.setTransform(1, 0, 0, 1, 0, 0);
    regionCtx.globalCompositeOperation = 'source-over';
    regionCtx.clearRect(0, 0, size, size);
    regionCtx.save();
    regionCtx.translate(centerX + translateX, centerY + translateY);
    regionCtx.rotate(rotation);
    regionCtx.scale(scale, scale);
    regionCtx.translate(-centerX, -centerY);
    regionCtx.drawImage(baseCanvas, 0, 0, size, size);
    regionCtx.restore();

    // Feather the animated cutout into the still base. This keeps the canvas
    // anchored while only the detected head/hand/product/ingredient region moves.
    regionCtx.globalCompositeOperation = 'destination-in';
    regionCtx.save();
    regionCtx.translate(centerX, centerY);
    regionCtx.scale(width / 2, height / 2);
    const mask = regionCtx.createRadialGradient(0, 0, .68, 0, 0, 1);
    mask.addColorStop(0, 'rgba(0,0,0,1)');
    mask.addColorStop(.78, 'rgba(0,0,0,.96)');
    mask.addColorStop(1, 'rgba(0,0,0,0)');
    regionCtx.fillStyle = mask;
    regionCtx.fillRect(-1, -1, 2, 2);
    regionCtx.restore();
    regionCtx.globalCompositeOperation = 'source-over';
    ctx.drawImage(regionCanvas, 0, 0);
  };

  const drawSparkle = (x, y, radius, alpha) => {
    if (alpha <= 0) return;
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = alpha;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(x, y - radius);
    ctx.quadraticCurveTo(x + radius * .16, y - radius * .16, x + radius, y);
    ctx.quadraticCurveTo(x + radius * .16, y + radius * .16, x, y + radius);
    ctx.quadraticCurveTo(x - radius * .16, y + radius * .16, x - radius, y);
    ctx.quadraticCurveTo(x - radius * .16, y - radius * .16, x, y - radius);
    ctx.fill();
    ctx.restore();
  };

  const renderFrame = progress => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, size, size);
    const loop = progress * Math.PI * 2;
    ctx.drawImage(baseCanvas, 0, 0, size, size);
    motionPlan.regions.slice(0, 3).forEach((region, regionIndex) => drawMotionRegion(region, progress, regionIndex));
    ctx.drawImage(overlayCanvas, 0, 0, size, size);

    if (index === 4 || /shine|sparkle/i.test(motionPlan.scene || '')) {
      // A moving highlight is clipped to the copy layer; all photographic
      // content remains anchored while only the headline catches the light.
      shineCtx.clearRect(0, 0, size, size);
      shineCtx.drawImage(overlayCanvas, 0, 0, size, size);
      shineCtx.globalCompositeOperation = 'source-atop';
      const shineX = -240 + progress * (size + 480);
      const shine = shineCtx.createLinearGradient(shineX - 90, 0, shineX + 90, size);
      shine.addColorStop(0, 'rgba(255,255,255,0)');
      shine.addColorStop(.48, 'rgba(255,255,255,0)');
      shine.addColorStop(.5, 'rgba(255,255,255,.95)');
      shine.addColorStop(.52, 'rgba(255,244,186,.9)');
      shine.addColorStop(1, 'rgba(255,255,255,0)');
      shineCtx.fillStyle = shine;
      shineCtx.fillRect(0, 0, size, size);
      shineCtx.globalCompositeOperation = 'source-over';
      ctx.drawImage(shineCanvas, 0, 0);
    }

    const blink = Math.pow(Math.max(0, Math.sin(loop * 2)), 5);
    drawSparkle(632, 116, 13, .72 * blink);
    drawSparkle(92, 574, 9, .58 * Math.pow(Math.max(0, Math.sin(loop * 2 + 2.1)), 5));
    if (ratio === '1:1') return ctx.getImageData(0, 0, size, size).data;
    const exportGradient = getBrandGradient(index);
    const background = outputCtx.createLinearGradient(0, 0, outputWidth, outputHeight);
    background.addColorStop(0, exportGradient.from);
    background.addColorStop(1, exportGradient.to);
    outputCtx.fillStyle = background;
    outputCtx.fillRect(0, 0, outputWidth, outputHeight);
    const stageSize = Math.min(outputWidth, outputHeight);
    outputCtx.drawImage(canvas, (outputWidth - stageSize) / 2, (outputHeight - stageSize) / 2, stageSize, stageSize);
    return outputCtx.getImageData(0, 0, outputWidth, outputHeight).data;
  };

  const palette = quantize(renderFrame(.5), 256, { format: 'rgb565' });
  const gif = GIFEncoder();
  for (let frame = 0; frame < frameCount; frame++) {
    const indexed = applyPalette(renderFrame(frame / frameCount), palette, 'rgb565');
    gif.writeFrame(indexed, outputWidth, outputHeight, {
      palette: frame === 0 ? palette : undefined,
      delay: 120,
      repeat: 0
    });
  }
  gif.finish();
  return new Blob([gif.bytes()], { type: 'image/gif' });
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function prepareCreativeGif(index, save = false, ratio = '1:1') {
  const item = state.generated[index];
  item.gifBlobs ||= {};
  item.gifUrls ||= {};
  if (!item.gifBlobs[ratio]) {
    item.gifBlobs[ratio] = await encodeCreativeGif(index, ratio);
    item.gifUrls[ratio] = URL.createObjectURL(item.gifBlobs[ratio]);
  }
  if (save) {
    const saved = await postJson('/api/save-animation', {
      image: await blobToDataUrl(item.gifBlobs[ratio]),
      index: index + 1,
      slug: `${state.analysis?.brand || 'brand'}-${item.concept.id || index + 1}-${ratio.replace(':', 'x')}`
    });
    item.savedFile = saved.filename;
  }
  return item.gifUrls[ratio];
}

async function prepareCreativeImage(index, save = false, ratio = '1:1') {
  const item = state.generated[index];
  const image = await composeAspectCreative(index, ratio);
  if (save) {
    const saved = await postJson('/api/save-creative', {
      image,
      index: index + 1,
      slug: `${state.analysis?.brand || 'brand'}-${item.concept.id || index + 1}-${ratio.replace(':', 'x')}`
    });
    item.savedImageFile = saved.filename;
  }
  return image;
}

async function setOutputMode(index, mode) {
  const item = state.generated[index];
  const card = $(`.creative-card[data-index="${index}"]`);
  if (!item || !card || !['image', 'gif'].includes(mode)) return;
  item.outputMode = mode;
  card.querySelectorAll('[data-output-mode]').forEach(button => button.classList.toggle('active', button.dataset.outputMode === mode));
  const downloadButton = card.querySelector('[data-action="download"]');
  downloadButton.title = mode === 'gif' ? 'Download GIF' : 'Download PNG image';
  if (!item.ready) return;
  const preview = card.querySelector('.creative-preview');
  const image = preview.querySelector('img');
  if (mode === 'image') {
    preview.classList.remove('animated-ready', 'encoding');
    image.src = item.image;
    return;
  }
  try {
    preview.classList.add('encoding');
    image.src = await prepareCreativeGif(index, false, '1:1');
    preview.classList.add('animated-ready');
  } catch (error) {
    toast(error.message);
  } finally {
    preview.classList.remove('encoding');
  }
}

async function downloadCreative(index) {
  const card = $(`.creative-card[data-index="${index}"]`);
  const preview = card?.querySelector('.creative-preview');
  try {
    const item = state.generated[index];
    preview?.classList.add('loading', 'encoding');
    const ratio = item.aspectRatio || '1:1';
    const mode = item.outputMode || 'gif';
    const exportSize = mode === 'image' ? 1920 : ratio === '1:1' ? 720 : 960;
    const dimensions = getAspectDimensions(ratio, exportSize);
    const link = document.createElement('a');
    const baseName = `${(state.analysis?.brand || 'brand').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${item.concept.id || index + 1}-${ratio.replace(':', 'x')}`;
    link.download = `${baseName}.${mode === 'gif' ? 'gif' : 'png'}`;
    link.href = mode === 'gif'
      ? await prepareCreativeGif(index, false, ratio)
      : await prepareCreativeImage(index, false, ratio);
    link.click();
    toast(`Exported ${dimensions.width} × ${dimensions.height} ${mode === 'gif' ? 'GIF' : 'PNG'}`);
  } catch (error) {
    toast(error.message);
  } finally {
    preview?.classList.remove('loading', 'encoding');
  }
}

function resetProject() {
  clearVideo();
  state.analysis = null;
  clearAllGifCaches();
  state.generated = [];
  state.editTarget = null;
  state.editAttachments = [];
  state.editMessages = [];
  el.creativeGrid.innerHTML = '';
  el.analysisLoader.classList.remove('hidden');
  el.analysisResults.classList.add('hidden');
  switchStep(1);
}

el.videoInput.addEventListener('change', event => setVideo(event.target.files[0]));
['dragenter', 'dragover'].forEach(type => el.dropzone.addEventListener(type, event => { event.preventDefault(); el.dropzone.classList.add('dragging'); }));
['dragleave', 'drop'].forEach(type => el.dropzone.addEventListener(type, event => { event.preventDefault(); el.dropzone.classList.remove('dragging'); }));
el.dropzone.addEventListener('drop', event => setVideo(event.dataTransfer.files[0]));
$('#replaceVideo').addEventListener('click', clearVideo);
el.analyzeButton.addEventListener('click', runAnalysis);
$('#generateButton').addEventListener('click', runGeneration);
$('#backToSource').addEventListener('click', () => switchStep(1));
$('#backToAnalysis').addEventListener('click', () => switchStep(2));
$('#newProject').addEventListener('click', resetProject);
$('#regenerateAll').addEventListener('click', generateAll);
el.copilotPrompt.addEventListener('input', refreshCopilot);
el.copilotPrompt.addEventListener('keydown', event => {
  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) applyCopilotEdit();
});
el.copilotFiles.addEventListener('change', event => addReferenceFiles(event.target.files));
el.copilotSend.addEventListener('click', applyCopilotEdit);
el.copilotTarget.querySelector('button').addEventListener('click', () => { state.editTarget = null; refreshCopilot(); });
$('#copilotCollapse').addEventListener('click', event => {
  const collapsed = $('#creativeCopilot').classList.toggle('collapsed');
  event.currentTarget.textContent = collapsed ? '+' : '−';
  event.currentTarget.setAttribute('aria-expanded', String(!collapsed));
});
$('#copySetup').addEventListener('click', async () => {
  const command = '$env:GEMINI_API_KEY = "your-new-key"; npm start';
  await navigator.clipboard.writeText(command).catch(() => { });
  toast('Setup command copied');
});
$$('.step').forEach((step, index) => step.addEventListener('click', () => {
  const target = index + 1;
  if (target === 1 || (target === 2 && state.analysis) || (target === 3 && state.generated.length)) switchStep(target);
}));

initialize();
