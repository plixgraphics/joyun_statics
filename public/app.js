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
    el.apiStatus.innerHTML = `<i></i>${state.configured ? 'OpenAI connected' : 'OpenAI required'}`;
    el.apiStatus.title = state.configured ? `${status.analysisModel} · ${status.imageModel}${status.chatConfigured ? ` · Copilot: ${status.chatModel}` : ' · Groq copilot unavailable'}` : 'Set OPENAI_API_KEY and restart to enable recomposition';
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
    el.apiStatus.innerHTML = '<i></i>OpenAI required';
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
  el.sourceHint.textContent = state.configured ? 'Eight key frames will be analyzed' : 'Connect OpenAI to continue';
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
  el.sourceHint.textContent = 'Eight key frames will be analyzed';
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

  // Strategic sampling:
  // 1. DENSE sampling in first 4 seconds where DTC videos hook and feature the physical product pack shot & dispense
  // 2. Mid-video frames for model face, texture demonstration, and skin finish
  // 3. Final frame for brand end-card with official logo, tagline, and website
  const sampleTimes = [
    Math.min(0.8, d * 0.05),
    Math.min(1.5, d * 0.08),
    Math.min(2.3, d * 0.11),
    Math.min(3.2, d * 0.14),
    d * 0.22,
    d * 0.42,
    d * 0.62,
    d * 0.82,
    Math.max(d - 0.8, d * 0.96)
  ];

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
  sourceOverlaysToRemove: ['all burned-in subtitles', 'social video UI', 'watermarks and progress bars'],
  cleanAssetPlan: { model: 'same featured model', products: 'front-facing clean pack shots', props: 'only reusable non-text props' },
  observedClaims: ['Product-led skincare routine', 'Playful, youthful beauty positioning'],
  visualMotifs: ['glossy flower sticker', 'soft sparkle', 'rounded offer pill'],
  concepts: [
    { id: 'lineup', name: 'Product lineup', headline: 'The full routine, looking iconic', support: 'A clean studio lineup built from source products', price: '', cta: 'SHOP NOW', composition: 'fully recomposed product lineup with mascot or prop and benefit callouts' },
    { id: 'model', name: 'Model hero', headline: 'A fresh face for your routine', support: 'Same model and product in a new editorial scene', price: '', cta: 'SHOP NOW', composition: 'same model newly staged with isolated product in the foreground' },
    { id: 'texture', name: 'Texture proof', headline: 'Texture you have to see', support: 'A clean macro demonstration with separate pack shot', price: '', cta: 'SHOP NOW', composition: 'new macro texture scene with isolated product and no source captions' },
    { id: 'ingredient', name: 'Ingredient world', headline: 'Powered by the good stuff', support: 'A graphic ingredient world with polished callouts', price: '', cta: 'SHOP NOW', composition: 'product pedestal with ingredient-inspired glossy motifs' },
    { id: 'offer', name: 'Promo poster', headline: 'Meet your next skincare favorite', support: 'An editorial campaign poster with bold offer space', price: '', cta: 'SHOP NOW', composition: 'out-of-home poster scene with same model, pack shots and sale zone' }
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
    toast('Connect OpenAI first—screenshot fallback has been disabled.');
    el.connectionCallout.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }
  switchStep(2);
  el.analysisLoader.classList.remove('hidden');
  el.analysisResults.classList.add('hidden');
  el.progressBar.style.width = '5%';
  try {
    state.frames = await extractFrames(8);
    el.analysisProgress.textContent = state.configured ? 'Identifying product, packaging and talent…' : 'Building demo creative directions…';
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
  el.dnaGrid.innerHTML = `
    <article class="dna-card"><span>BRAND + PRODUCT</span><h3>${escapeHtml(a.brand)} · ${escapeHtml(a.product)}</h3><p>${escapeHtml(a.packaging)}</p></article>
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
  { copy: 'copy-center', align: 'center', x: .08, y: .048, width: .84, height: .30, cta: 'center', badge: 'badge-right' }
];

// Joyun brandbook typography: Bricolage Grotesque for headlines, Montserrat
// Medium for support/subheads and Montserrat Regular for body copy.
const typeTreatments = [
  { className: 'type-joyun-hero', family: 'Bricolage Grotesque', weight: 700, leadSize: 44, focusSize: 104, uppercase: false },
  { className: 'type-joyun-soft', family: 'Bricolage Grotesque', weight: 700, leadSize: 42, focusSize: 108, uppercase: false },
  { className: 'type-joyun-caps', family: 'Bricolage Grotesque', weight: 700, leadSize: 40, focusSize: 98, uppercase: true },
  { className: 'type-joyun-wide', family: 'Bricolage Grotesque', weight: 700, leadSize: 38, focusSize: 94, uppercase: true },
  { className: 'type-joyun-poster', family: 'Bricolage Grotesque', weight: 700, leadSize: 40, focusSize: 100, uppercase: true }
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
  article.className = `creative-card ${treatment.className}`;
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
  state.generated[index] = { image: '', concept: { ...concept }, ready: false };
  const priceDisplay = formatPrice(concept.price);
  article.innerHTML = `
    <div class="creative-preview loading">
      <img src="${placeholder}" alt="${escapeHtml(concept.name)} visual">
      <span class="recomposed-badge ${position.badge}">AI RECOMPOSED</span>
      <div class="creative-copy ${position.copy}"><h3>${headlineMarkup(concept)}</h3><p>${escapeHtml(concept.support)}</p></div>
      <div class="cta-pill ${position.cta}">${priceDisplay ? `<span>${escapeHtml(priceDisplay)}</span>` : ''}<b>${escapeHtml(concept.cta || 'SHOP NOW')}</b></div>
    </div>
    <div class="creative-body">
      <header><strong>${escapeHtml(concept.name)}</strong><div class="card-actions"><button type="button" class="ai-edit-button" data-action="edit" title="Edit with AI"><span>✦</span> Edit with AI</button><button type="button" data-action="retry" title="Regenerate">↻</button><button type="button" data-action="download" title="Download PNG" disabled>↓</button></div></header>
      <input aria-label="Headline" value="${escapeHtml(concept.headline)}" maxlength="48">
    </div>`;
  const input = article.querySelector('input');
  input.addEventListener('input', () => {
    state.generated[index].concept.headline = input.value;
    article.querySelector('.creative-copy h3').innerHTML = headlineMarkup(state.generated[index].concept);
    fitCreativeCopy(article);
  });
  article.querySelector('[data-action="edit"]').addEventListener('click', () => selectEditTarget(index));
  article.querySelector('[data-action="retry"]').addEventListener('click', () => generateOne(index, article, true));
  article.querySelector('[data-action="download"]').addEventListener('click', () => downloadCreative(index));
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
  const pending = addCopilotMessage('assistant', `<span class="typing">Thinking with Groq<i></i><i></i><i></i></span>`);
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
    card.querySelector('.creative-preview img').src = result.image;
    pending.querySelector('p').innerHTML = `Done — I updated <b>${escapeHtml(item.concept.name)}</b>. The product-matched typography remains editable and unchanged.`;
    try {
      const composed = await composeCreative(index);
      await postJson('/api/save-creative', { image: composed, index: index + 1, slug: `${state.analysis?.brand || 'brand'}-${item.concept.id || index + 1}` });
    } catch (saveError) { console.error('Could not save edited creative', saveError); }
    el.copilotPrompt.value = '';
    state.editAttachments = [];
    toast('Creative updated');
  } catch (error) {
    pending.querySelector('p').textContent = `I couldn't complete that request: ${error.message}`;
    toast(error.message);
  } finally {
    state.editBusy = false;
    preview.classList.remove('editing');
    refreshCopilot();
  }
}

async function runGeneration() {
  if (!state.configured) {
    toast('OpenAI is required for element recomposition.');
    switchStep(1);
    return;
  }
  switchStep(3);
  const concepts = (state.analysis?.concepts || demoAnalysis.concepts).slice(0, 5);
  while (concepts.length < 5) concepts.push({ ...demoAnalysis.concepts[concepts.length] });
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
  preview.classList.add('loading');
  preview.classList.remove('failed');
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
    state.generated[index].ready = true;
    card.querySelector('.creative-preview img').src = result.image;
    card.querySelector('[data-action="download"]').disabled = false;
    try {
      const composed = await composeCreative(index);
      const saved = await postJson('/api/save-creative', {
        image: composed,
        index: index + 1,
        slug: `${state.analysis?.brand || 'brand'}-${state.generated[index].concept.id || index + 1}`
      });
      state.generated[index].savedFile = saved.filename;
    } catch (saveError) {
      console.error('Could not save composed creative', saveError);
    }
  } catch (error) {
    console.error(error);
    preview.classList.add('failed');
    state.generated[index].ready = false;
    card.querySelector('[data-action="download"]').disabled = true;
    toast(`Creative ${index + 1}: ${error.message}`);
  } finally {
    preview.classList.remove('loading');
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

async function composeCreative(index) {
  const item = state.generated[index];
  if (!item?.ready || !item.image) {
    throw new Error('Generate this recomposed creative before exporting.');
  }
  const concept = item.concept;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1080;
  const ctx = canvas.getContext('2d');
  await document.fonts?.ready?.catch?.(() => {});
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
  ctx.font = '600 24px Montserrat, Arial, sans-serif';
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

async function downloadCreative(index) {
  try {
    const item = state.generated[index];
    const link = document.createElement('a');
    link.download = `${(state.analysis?.brand || 'brand').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${item.concept.id || index + 1}.png`;
    link.href = await composeCreative(index);
    link.click();
    toast('Exported 1080 × 1080 PNG');
  } catch (error) {
    toast(error.message);
  }
}

function resetProject() {
  clearVideo();
  state.analysis = null;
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
  const command = '$env:OPENAI_API_KEY = "your-new-key"; npm start';
  await navigator.clipboard.writeText(command).catch(() => { });
  toast('Setup command copied');
});
$$('.step').forEach((step, index) => step.addEventListener('click', () => {
  const target = index + 1;
  if (target === 1 || (target === 2 && state.analysis) || (target === 3 && state.generated.length)) switchStep(target);
}));

initialize();
