'use strict';
// Shared helpers for the signed-in pages. Loaded before the page script.
let csrfToken = '';
function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function field(form, caption, name, value, kind = 'input') {
  const label = el('label', caption);
  const control = document.createElement(kind);
  control.name = name;
  control.value = value ?? '';
  if (kind === 'input') control.type = 'text';
  label.append(control);
  form.append(label);
  return control;
}
async function request(path, method = 'GET', body) {
  const options = {method, headers: {}};
  if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.headers['X-CSRF-Token'] = csrfToken;
    options.body = JSON.stringify(body);
  }
  const response = await fetch(path, options);
  let data;
  try { data = await response.json(); }
  catch (_) {  // A proxy or CDN error page, not our JSON API.
    if (response.status === 401) { location.assign('/login'); throw Error('Session expired'); }
    throw Error('The server returned an unexpected response (HTTP ' + response.status + '). Please try again.');
  }
  if (response.status === 401) { location.assign('/login'); throw Error('Session expired'); }
  if (!response.ok) throw Error(data.error || 'Request failed (' + response.status + ')');
  return data;
}
// Icons are Font Awesome Free (self-hosted, see THIRD_PARTY_LICENSES.md): a name here maps to its class.
const ICONS = {
  'sender-star': 'fa-solid fa-user-check', 'sender-star-off': 'fa-regular fa-user', search: 'fa-solid fa-magnifying-glass', refresh: 'fa-solid fa-rotate', pencil: 'fa-regular fa-pen-to-square',
  history: 'fa-solid fa-clock-rotate-left', check: 'fa-solid fa-check', 'check-double': 'fa-solid fa-check-double', plus: 'fa-solid fa-plus',
  mail: 'fa-regular fa-envelope', sent: 'fa-solid fa-paper-plane', received: 'fa-solid fa-inbox', paperclip: 'fa-solid fa-paperclip', download: 'fa-solid fa-download',
  eye: 'fa-regular fa-eye', language: 'fa-solid fa-language', sparkles: 'fa-solid fa-wand-magic-sparkles', ai: 'fa-solid fa-robot', upload: 'fa-solid fa-arrow-up-from-bracket',
  reply: 'fa-solid fa-reply', copy: 'fa-regular fa-copy', trash: 'fa-regular fa-trash-can', xmark: 'fa-solid fa-xmark', play: 'fa-solid fa-play', 'rotate-left': 'fa-solid fa-rotate-left', 'rotate-right': 'fa-solid fa-rotate-right', clock: 'fa-regular fa-clock', archive: 'fa-solid fa-box-archive', star: 'fa-solid fa-star', 'star-off': 'fa-regular fa-star'
};
// Message text with web addresses made clickable. Only http(s) links, always in a new tab and without handing the page
// to the destination (noopener) or telling it where you came from (noreferrer). The text itself stays plain text nodes.
function linkedText(text, className) {
  const box = el('pre', undefined, className);
  const pattern = /https?:\/\/[^\s<>"'`]+/gi;
  let last = 0, match;
  while ((match = pattern.exec(text)) !== null) {
    let url = match[0];
    for (;;) {   // Punctuation that ends a sentence is not part of the address; a closing bracket is only if it was opened inside.
      const end = url.slice(-1);
      const open = {')': '(', ']': '[', '}': '{'}[end];
      if (/[.,;:!?'"*_]/.test(end) || (open && url.split(end).length > url.split(open).length)) url = url.slice(0, -1);
      else break;
    }
    let valid = false;
    try { valid = ['http:', 'https:'].includes(new URL(url).protocol); } catch (_) { /* not an address */ }
    if (!valid || url.length < 9) continue;
    box.append(document.createTextNode(text.slice(last, match.index)));
    const link = document.createElement('a');
    link.href = url; link.target = '_blank'; link.rel = 'noopener noreferrer nofollow ugc';
    link.title = 'Opens in a new tab: ' + url;
    link.textContent = url;
    box.append(link);
    last = match.index + url.length;
    pattern.lastIndex = last;
  }
  box.append(document.createTextNode(text.slice(last)));
  return box;
}
// Plain text of the original-design HTML. DOMParser makes an inert document (no scripts run, nothing is fetched).
function designText(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script,style,head,template,noscript').forEach(node => node.remove());
  const block = /^(ADDRESS|ARTICLE|ASIDE|BLOCKQUOTE|DIV|DL|DT|DD|FIELDSET|FIGURE|FOOTER|FORM|H[1-6]|HEADER|HR|LI|MAIN|NAV|OL|P|PRE|SECTION|TABLE|TR|UL)$/;
  let out = '';
  const walk = node => {
    if (node.nodeType === Node.TEXT_NODE) { out += node.nodeValue.replace(/\s+/g, ' '); return; }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    if (node.tagName === 'BR') { out += '\n'; return; }
    if (node.tagName === 'IMG') { const alt = (node.getAttribute('alt') || '').trim(); if (alt) out += alt; return; }
    const breaks = block.test(node.tagName);
    if (breaks) out += '\n';
    for (const child of node.childNodes) walk(child);
    if (node.tagName === 'TD' || node.tagName === 'TH') out += '\t';
    if (breaks) out += '\n';
  };
  walk(doc.body || doc.documentElement);
  return out.replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n').replace(/\t+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
function mailBodyView(message) {
  const box = el('div', undefined, 'mail-body-view');
  const text = linkedText(message.body_text || message.snippet || '(No text content)', 'message-body');
  const copy = iconButton('copy', 'Copy');
  let showingOriginal = false, copyTimer = 0;
  const flash = label => { copy.lastChild.textContent = label; clearTimeout(copyTimer); copyTimer = setTimeout(() => { copy.lastChild.textContent = 'Copy'; }, 2000); };
  copy.addEventListener('click', async () => {
    copy.disabled = true;
    try {
      let content = message.body_text || message.snippet || '';
      if (showingOriginal) {
        // The design preview sits in a sandboxed frame we cannot read, so fetch the same document and take its text.
        const response = await fetch('/api/connectors/gmail/messages/' + encodeURIComponent(message.id) + '/design', {credentials: 'same-origin'});
        if (!response.ok) throw new Error('HTTP ' + response.status);
        content = designText(await response.text()) || content;
      }
      await navigator.clipboard.writeText(content);
      flash('Copied');
    } catch (_) { flash('Copy failed'); }
    finally { copy.disabled = false; }
  });
  if (!message.has_html) {
    const bar = el('div', undefined, 'mail-view-controls');
    bar.append(copy);
    box.append(bar, text);
    return box;
  }
  const controls = el('div', undefined, 'mail-view-controls');
  const design = iconButton('eye', 'Original design');
  const easy = iconButton('list-check', 'Easy read');
  const remote = iconButton('eye', 'Load remote images');
  const note = el('p', undefined, 'meta mail-view-note');
  const frame = el('iframe', undefined, 'mail-design-frame');
  frame.title = 'Original email design';
  // Only the nonce-protected preview bootstrap can run. The frame keeps an opaque origin.
  frame.setAttribute('sandbox', 'allow-scripts allow-popups allow-popups-to-escape-sandbox');
  frame.referrerPolicy = 'no-referrer';
  frame.loading = 'eager';
  let frameReady = false;
  let previewKey = '', imagesStarted = false;
  let stopWaitingForPreview = () => {};
  let remoteImages = Boolean(userSettings.load_remote_images);
  const updateRemote = () => {
    remote.replaceChildren(icon('eye'), document.createTextNode(remoteImages ? ' Hide remote images' : ' Load remote images'));
    note.textContent = remoteImages ? 'Remote images are loaded from the sender’s servers. Links open in a new tab.' : 'Remote images are off. Links open in a new tab.';
  };
  const previewUrl = () => '/api/connectors/gmail/messages/' + encodeURIComponent(message.id) +
    '/design?preview_key=' + previewKey + (remoteImages ? '&remote_images=true' : '');
  const paintPreview = () => {
    frame.hidden = !showingOriginal || !frameReady;
    text.hidden = showingOriginal && frameReady;
    if (!frame.hidden && !imagesStarted) {
      imagesStarted = true;
      frame.contentWindow.postMessage({type: 'inboxtend-preview-images', key: previewKey}, '*');
    }
  };
  const loadPreview = () => {
    stopWaitingForPreview();
    frameReady = false;
    imagesStarted = false;
    previewKey = crypto.randomUUID().replaceAll('-', '');
    const ready = event => {
      if (event.source !== frame.contentWindow || event.origin !== 'null' ||
          event.data?.type !== 'inboxtend-preview-ready' || event.data.key !== previewKey) return;
      stopWaitingForPreview();
      frameReady = true;
      paintPreview();
    };
    const timeout = setTimeout(() => stopWaitingForPreview(), 30000);
    stopWaitingForPreview = () => {
      clearTimeout(timeout);
      window.removeEventListener('message', ready);
    };
    window.addEventListener('message', ready);
    paintPreview();
    frame.src = previewUrl();
  };
  const show = original => {
    showingOriginal = original;
    design.setAttribute('aria-pressed', String(original));
    easy.setAttribute('aria-pressed', String(!original));
    remote.hidden = note.hidden = !original;
    paintPreview();
    if (original && !frame.hasAttribute('src')) loadPreview();
  };
  design.addEventListener('click', () => show(true));
  easy.addEventListener('click', () => show(false));
  remote.addEventListener('click', () => {
    remoteImages = !remoteImages;
    loadPreview();
    updateRemote();
  });
  updateRemote();
  controls.append(design, easy, remote, copy);
  box.append(controls, note, frame, text);
  show(true);
  return box;
}
function icon(name) {
  const node = document.createElement('i');
  node.className = (ICONS[name] || 'fa-solid fa-circle') + ' fa-fw';
  node.setAttribute('aria-hidden', 'true');
  return node;
}
// "Archive this sender": their mail is marked read and filed under Archived, now and on every later sync. Press again to undo.
function archiveSenderButton(message, onChange) {
  const button = iconButton('archive', '');
  const paint = () => {
    button.replaceChildren(icon('archive'), document.createTextNode(message.sender_archived ? 'Sender archived · undo' : 'Archive this sender'));
    button.title = message.sender_archived ? 'Stop archiving ' + message.sender_address + '; their mail goes back to the Inbox'
      : 'Mark all mail from ' + message.sender_address + ' as read and file it under Archived, also future mail';
  };
  paint();
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      if (message.sender_archived) {
        const result = await request('/api/archived/senders/remove', 'POST', {address: message.sender_address});
        message.sender_archived = false;
        notify(result.restored + ' message(s) from ' + message.sender_address + ' are back in the Inbox.');
      } else {
        const result = await request('/api/archived/senders', 'POST', {message_id: message.id});
        message.sender_archived = true;
        message.unread = false;
        notify(result.address + ' is archived: ' + result.archived + ' message(s) marked read and filed under Archived. Future mail is archived automatically.');
      }
      if (onChange) onChange(message.sender_archived);
      paint();
    } catch (error) { notify(error.message, true); }
    button.disabled = false;
  });
  return button;
}
// Importance: "Mark important" flags this one message; "Always important from this sender" adds a sender rule (the Important page lists the rules).
function importantButtons(message, onChange) {
  const one = iconButton('star', ''), sender = iconButton('star', '');
  const paint = () => {
    one.replaceChildren(icon(message.important ? 'star' : 'star-off'), document.createTextNode(message.important ? 'Important · undo' : 'Mark important'));
    one.title = message.important ? 'Remove the important mark from this message' : 'Make this message stand out and keep it out of Archived';
    sender.replaceChildren(icon(message.sender_important ? 'sender-star' : 'sender-star-off'), document.createTextNode(message.sender_important ? 'Sender is important · undo' : 'Always important from this sender'));
    sender.title = message.sender_important ? 'Stop marking mail from ' + message.sender_address + ' important' : 'Mark all mail from ' + message.sender_address + ' important, also future mail';
  };
  const done = () => { paint(); if (onChange) onChange(); };
  one.addEventListener('click', async () => {
    one.disabled = true;
    try {
      await request('/api/connectors/gmail/messages/' + encodeURIComponent(message.id) + '/important', 'POST', {important: !message.important});
      message.important = !message.important;
      notify(message.important ? 'Marked important.' : 'No longer marked important.');
      done();
    } catch (error) { notify(error.message, true); }
    one.disabled = false;
  });
  sender.addEventListener('click', async () => {
    sender.disabled = true;
    try {
      if (message.sender_important) {
        const rules = (await request('/api/important/rules')).rules;
        const rule = rules.find(r => r.kind === 'sender' && r.value === message.sender_address);
        if (rule) await request('/api/important/rules/remove', 'POST', {id: rule.id});
        message.sender_important = false;
        notify('Mail from ' + message.sender_address + ' is no longer marked important automatically.');
        const fresh = await request('/api/connectors/gmail/messages/' + encodeURIComponent(message.id));
        message.important = fresh.message.important;
      } else {
        const result = await request('/api/important/rules', 'POST', {message_id: message.id});
        message.sender_important = true; message.important = true;
        notify(result.value + ' is important: ' + result.marked + ' message(s) marked. Future mail is marked automatically.');
      }
      done();
    } catch (error) { notify(error.message, true); }
    sender.disabled = false;
  });
  paint();
  return [one, sender];
}
function iconButton(name,label) {
  const button=el('button',undefined,'icon-button');
  button.type='button';
  button.append(icon(name),document.createTextNode(label));
  return button;
}
// Each toast owns its timer so a sync notice cannot cancel an Undo action.
const toastTimers = new WeakMap();
function clearToast(banner) {
  clearTimeout(toastTimers.get(banner));
  toastTimers.delete(banner);
  banner.replaceChildren();
  banner.classList.remove('arriving', 'departing');
}

// An expanding corona and two rings crest just above the message as it lands.
function supernova(banner) {
  if (!banner.animate) return;
  const burst = el('span', undefined, 'toast-nova');
  burst.setAttribute('aria-hidden', 'true');
  banner.append(burst);
  const play = (name, frames, duration, delay = 0) => {
    const part = el('span', undefined, name);
    burst.append(part);
    return part.animate(frames, {duration, delay: 390 + delay, fill:'both', easing:'ease-out'});
  };
  play('nova-core', [
    {opacity:0, transform:'scale(.04)'},
    {opacity:1, transform:'scale(.75)', offset:.18},
    {opacity:.5, transform:'scale(1)', offset:.43},
    {opacity:0, transform:'scale(1.3)'}
  ], 780);
  play('nova-flare', [
    {opacity:0, transform:'scale(.05)'},
    {opacity:1, transform:'scale(.82,1)', offset:.22},
    {opacity:0, transform:'scale(1,.1)'}
  ], 620);
  for (const tilt of [1, .34]) {
    const scale = r => 'scale(' + r + ',' + r * tilt + ')';
    play('nova-ring', [
      {opacity:0, transform:scale(.05)},
      {opacity:.85, transform:scale(.36), offset:.16},
      {opacity:0, transform:scale(tilt === 1 ? .85 : 1.55)}
    ], 850, tilt === 1 ? 95 : 145);
  }
  // Stagger the rays, keeping the lower arc clear for reading and Undo.
  const radius = Math.min(innerWidth * .46, 210);
  for (let i = 0; i < 48; i++) {
    const angle = 179 + i * 3.85 + Math.sin(i * 5) * 2;
    const distance = radius * (.35 + .65 * ((i * 17) % 37) / 36);
    const at = (r, length) => 'rotate(' + angle + 'deg) translateX(' + r + 'px) scaleX(' + length + ')';
    const ray = play('nova-ray', [
      {opacity:0, transform:at(2,.05)},
      {opacity:1, transform:at(distance * .38, i % 3 ? .45 : 1), offset:.23},
      {opacity:.88, transform:at(distance * .8,.14), offset:.56},
      {opacity:0, transform:at(distance,.03)}
    ], 580 + (i % 6) * 85, 100 + (i % 4) * 24);
    // The final ray has the longest delay and lifetime.
    if (i === 47) ray.onfinish = () => burst.remove();
  }
}

function flyToast(banner, message, hold, action) {
  clearToast(banner);
  const star = el('span', undefined, 'toast-star');
  star.setAttribute('aria-hidden', 'true');
  banner.append(el('span', message, 'toast-message'));
  if (action) banner.append(action);
  banner.append(star);
  void banner.offsetWidth;
  banner.classList.add('arriving');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!reduced) supernova(banner);
  toastTimers.set(banner, setTimeout(() => {
    if (reduced) return clearToast(banner);
    banner.classList.replace('arriving', 'departing');
    toastTimers.set(banner, setTimeout(() => clearToast(banner), 420));
  }, hold + (reduced ? 0 : 540)));
}

function showNotice(banner, message, error = false) {
  banner.classList.toggle('error', error);
  if (!message || !banner.classList.contains('app-toast')) {
    clearToast(banner);
    banner.textContent = message || '';
    return;
  }
  flyToast(banner, message, error ? 8000 : 4000);
}

function notify(message, error = false) {
  const banner = document.getElementById('notice');
  if (!banner) return;
  if (banner.dataset.toastReady === 'true') {
    banner.dispatchEvent(new CustomEvent('inboxtend:notice', {detail:{message,error}}));
  } else {
    showNotice(banner, message, error);
  }
}

// Resolves once the session (and CSRF token) is known; page scripts await it.
const sessionReady = request('/api/session').then(session => { csrfToken = session.csrf_token; return session; });
// Tell the server about actual interaction so scheduled mail sync waits for five quiet minutes.
let activitySentAt = 0;
function notePageActivity() {
  if (document.hidden || Date.now() - activitySentAt < 30000) return;
  activitySentAt = Date.now();
  sessionReady.then(() => request('/api/activity', 'POST', {})).catch(() => {});
}
for (const eventName of ['pointerdown', 'keydown', 'scroll']) {
  document.addEventListener(eventName, notePageActivity, {passive: true});
}
document.addEventListener('visibilitychange', notePageActivity);
sessionReady.then(notePageActivity).catch(() => {});
let userSettings = {timezone: 'Pacific/Saipan', due_soon_hours: 48, default_priority: 'medium', inbox_view: 'people', mark_read_on_open: true, load_remote_images: false, gmail_write_read: false, ai_enabled: false, ai_provider: 'codex', translate_enabled: false, translate_language: 'zh', flags_enabled: false, topics_enabled: false};
const AI_PROVIDERS = {codex: {name: 'Codex', vendor: 'OpenAI'}, claude: {name: 'Claude', vendor: 'Anthropic'}};
function aiProvider() { return AI_PROVIDERS[userSettings.ai_provider] || AI_PROVIDERS.codex; }
// Resolves after the user's saved settings are loaded (falls back to the defaults above on failure).
const settingsReady = sessionReady.then(() => request('/api/settings')).then(result => { userSettings = result.settings; })
  .catch(() => {});
// "5 min ago", "3 h ago", "2 d ago", "3 w ago", "4 mo ago", "2 y ago". The exact time goes in the tooltip.
function agoLabel(ms) {
  if (!ms) return '';
  const seconds = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return minutes + ' min ago';
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + ' h ago';
  const days = Math.floor(hours / 24);
  if (days < 7) return days + ' d ago';
  if (days < 30) return Math.floor(days / 7) + ' w ago';
  if (days < 365) return Math.floor(days / 30) + ' mo ago';
  return Math.floor(days / 365) + ' y ago';
}
function agoSpan(ms, fallback = '') {
  if (!ms) return el('span', fallback, 'ago');
  const span = el('span', agoLabel(ms), 'ago');
  span.dataset.ago = String(ms);
  span.title = formatWhen(ms);
  return span;
}
// Keep every "x ago" on the page honest while it stays open.
function refreshAgo() {
  if (typeof document.querySelectorAll !== 'function') return;
  for (const node of document.querySelectorAll('[data-ago]')) node.textContent = agoLabel(Number(node.dataset.ago));
  for (const node of document.querySelectorAll('[data-tz]')) paintTimeChip(node);
}
if (typeof setInterval === 'function') setInterval(refreshAgo, 30000);
// The time where a correspondent is, from the UTC offset of their messages. No network, no AI.
function thereNow(offsetMinutes) {
  const t = new Date(Date.now() + offsetMinutes * 60000);
  const hour = t.getUTCHours();
  return {text: String(hour).padStart(2, '0') + ':' + String(t.getUTCMinutes()).padStart(2, '0'), night: hour >= 19 || hour < 7, asleep: hour >= 23 || hour < 7};
}
function paintTimeChip(node) {
  const there = thereNow(Number(node.dataset.tz));
  node.replaceChildren(el('i', undefined, 'fa-solid fa-fw ' + (there.night ? 'fa-moon' : 'fa-sun')), document.createTextNode(there.text));
  node.title = 'Local time there: ' + there.text + (there.asleep ? ' (probably asleep)' : '');
  node.dataset.asleep = String(there.asleep);
}
function timeChip(offsetMinutes) {
  if (offsetMinutes === null || offsetMinutes === undefined) return null;
  const chip = el('span', undefined, 'time-chip');
  chip.dataset.tz = String(offsetMinutes);
  paintTimeChip(chip);
  return chip;
}
const RELATIONSHIPS = {
  client: ['Client', 'fa-handshake'], colleague: ['Colleague', 'fa-users'], friend_family: ['Friend or family', 'fa-heart'],
  recruiter: ['Recruiter', 'fa-user-tie'], vendor: ['Vendor', 'fa-store'], service: ['Service', 'fa-headset'],
  newsletter: ['Newsletter', 'fa-newspaper'], automated: ['Automated', 'fa-robot'], other: ['Other', 'fa-user']
};
function chip(text, iconClass, tone, title) {
  const node = el('span', undefined, 'chip' + (tone ? ' ' + tone : ''));
  if (iconClass) node.append(el('i', undefined, 'fa-solid fa-fw ' + iconClass));
  node.append(document.createTextNode(text));
  if (title) node.title = title;
  return node;
}
function roughDuration(seconds) {
  if (seconds < 3600) return 'under an hour';
  if (seconds < 86400) return 'about ' + Math.round(seconds / 3600) + ' h';
  const days = Math.round(seconds / 86400);
  return 'about ' + days + (days === 1 ? ' day' : ' days');
}
// The little "contact card" for the sender of the open message. AI guesses are marked; the history is counted from your mail.
function personCard(person, item) {
  if (!person) return null;
  const guessed = userSettings.flags_enabled && person.guessed;
  const history = person.history;
  const card = el('section', undefined, 'person-card');
  const head = el('div', undefined, 'card-row');
  const flag = guessed ? flagEl(Object.assign({}, item, {country: person.country, country_conf: person.confidence, country_reason: person.reason})) : null;
  const where = [person.city, person.country ? countryName(person.country) : ''].filter(Boolean).join(', ');
  if (guessed && (flag || where)) { if (flag) head.append(flag); head.append(el('strong', where || 'Location unknown')); }
  const work = [person.role, person.company].filter(Boolean).join(' · ');
  if (guessed && work) head.append(chip(work, 'fa-briefcase', 'ai', 'AI guess from their signature'));
  if (guessed) {
    const [label, iconClass] = RELATIONSHIPS[person.relationship] || [];
    if (label && person.relationship !== 'unknown') head.append(chip(label, iconClass, 'ai', 'AI guess from the content'));
    if (person.language) head.append(chip('Writes ' + person.language, 'fa-language', 'ai', 'AI guess'));
    const style = [person.formality !== 'unknown' ? person.formality : '', person.brevity === 'short' ? 'concise' : person.brevity === 'long' ? 'long messages' : person.brevity === 'medium' ? 'medium length' : ''].filter(Boolean).join(', ');
    if (style) head.append(chip(style, 'fa-pen-nib', 'ai', 'AI guess from how they write'));
  }
  // The clock only means something for a known place; an offset of +00:00 alone is usually a server.
  const timeNow = history && (person.country || history.offset_minutes) ? timeChip(history.offset_minutes) : null;
  if (timeNow) { const there = el('span', undefined, 'chip'); there.append(el('span', 'There now', 'mr-1.5'), timeNow); if (timeNow.dataset.asleep === 'true') there.append(el('span', 'probably asleep', 'ml-1.5 text-slate-500')); head.append(there); }
  if (head.children.length) card.append(head);
  if (history) {
    const bits = [];
    bits.push('Known since ' + new Intl.DateTimeFormat(undefined, {timeZone: userSettings.timezone, month: 'short', year: 'numeric'}).format(new Date(history.since)));
    bits.push(history.count + (history.count === 1 ? ' email' : ' emails') + (history.sent ? ' (' + history.received + ' from them, ' + history.sent + ' from you)' : ''));
    if (!history.received) bits.push('no message from them yet');
    if (history.reply_seconds !== null) bits.push('usually replies in ' + roughDuration(history.reply_seconds));
    if (history.usual_hour !== null) bits.push('usually writes around ' + String(history.usual_hour).padStart(2, '0') + ':00 their time');
    card.append(el('p', bits.join(' · '), 'meta'));
  }
  if (!card.children.length) return null;
  if (guessed) card.append(el('p', 'Highlighted details are AI guesses and can be wrong; the rest is counted from your mail.', 'meta text-slate-400'));
  return card;
}
// What a message is about (guessed once per message by the AI): code -> [label, Font Awesome icon].
const TOPICS = {
  money: ['Money', 'fa-sack-dollar'], job: ['Work and jobs', 'fa-briefcase'], love: ['Love', 'fa-heart'],
  friends_family: ['Friends and family', 'fa-user-group'], travel: ['Travel', 'fa-plane'], shopping: ['Shopping and orders', 'fa-bag-shopping'],
  meeting: ['Meetings and scheduling', 'fa-calendar-days'], security: ['Account security', 'fa-lock'], health: ['Health', 'fa-heart-pulse'],
  legal: ['Legal and official', 'fa-scale-balanced'], education: ['Education', 'fa-graduation-cap'], tech: ['Tech', 'fa-laptop-code'],
  social: ['Social networks', 'fa-thumbs-up'], news: ['News and newsletters', 'fa-newspaper'], events: ['Events', 'fa-ticket'],
  food: ['Food', 'fa-utensils'], promo: ['Promotions', 'fa-tag']
};
// Small round icons for a list row (display only), or null when there is nothing to show.
function topicIcons(codes) {
  if (!userSettings.topics_enabled || !codes || !codes.length) return null;
  const box = el('span', undefined, 'topics');
  for (const code of codes) {
    const known = TOPICS[code];
    if (!known) continue;
    const badge = el('span', undefined, 'topic');
    badge.dataset.topic = code;
    badge.title = known[0];
    badge.setAttribute('role', 'img');
    badge.setAttribute('aria-label', known[0]);
    badge.append(el('i', undefined, 'fa-solid ' + known[1]));
    box.append(badge);
  }
  return box.children.length ? box : null;
}
// Labelled buttons for the open message; pressing one calls onPick(code), which shows all mail on that topic.
function topicButtons(codes, onPick) {
  if (!userSettings.topics_enabled || !codes || !codes.length) return null;
  const box = el('div', undefined, 'topics-row');
  box.append(el('span', 'About', 'meta'));
  for (const code of codes) {
    const known = TOPICS[code];
    if (!known) continue;
    const button = el('button', undefined, 'topic-chip');
    button.type = 'button';
    button.dataset.topic = code;
    button.title = 'Show all mail about ' + known[0].toLowerCase() + ' (AI guess)';
    button.append(el('i', undefined, 'fa-solid fa-fw ' + known[1]), document.createTextNode(known[0]));
    button.addEventListener('click', () => onPick(code));
    box.append(button);
  }
  return box.children.length > 1 ? box : null;
}
// Country name for an ISO code, in English.
function countryName(code) {
  try { return new Intl.DisplayNames(['en'], {type: 'region'}).of(code) || code; } catch (_) { return code; }
}
// A flag for the other party of a message or group (item.country comes from the AI guess), or null.
function flagEl(item) {
  if (!userSettings.flags_enabled || !item || !item.country) return null;
  const flag = el('span', undefined, 'fi fi-' + item.country.toLowerCase() + ' flag' + (item.country_conf === 'low' ? ' low' : ''));
  flag.title = countryName(item.country) + ' · AI guess, ' + (item.country_conf || 'low') + ' confidence' + (item.country_reason ? ': ' + item.country_reason : '');
  flag.setAttribute('role', 'img');
  flag.setAttribute('aria-label', countryName(item.country));
  return flag;
}
// 'today' | 'yesterday' | 'earlier' for a timestamp (ms since epoch), by calendar day in the Settings timezone.
function ageOf(ms) {
  if (!ms) return 'earlier';
  const day = value => {
    try { return new Intl.DateTimeFormat('en-CA', {timeZone: userSettings.timezone, year: 'numeric', month: '2-digit', day: '2-digit'}).format(value); }
    catch (_) { return new Date(value).toISOString().slice(0, 10); }
  };
  const today = day(new Date());
  const [y, m, d] = today.split('-').map(Number);
  const yesterday = new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);   // Calendar arithmetic, so daylight saving cannot skip a day.
  const when = day(new Date(ms));
  return when >= today ? 'today' : when === yesterday ? 'yesterday' : 'earlier';
}
// A Gmail timestamp (ms since epoch) shown in the timezone chosen in Settings.
function formatWhen(ms, fallback = '') {
  if (!ms) return fallback;
  try {
    return new Intl.DateTimeFormat(undefined, {timeZone: userSettings.timezone, dateStyle: 'medium', timeStyle: 'short'}).format(new Date(ms));
  } catch (_) { return new Date(ms).toLocaleString(); }
}
document.addEventListener('DOMContentLoaded', () => {
  const logout = document.getElementById('logout');
  const navToggle = document.getElementById('nav-toggle');
  const navBackdrop = document.getElementById('nav-backdrop');
  const nav = document.getElementById('primary-nav');
  if (logout && navToggle && navBackdrop && nav) {
    const smallScreen = window.matchMedia('(max-width: 767px)');
    const header = document.getElementById('app-navigation');
    const edge = el('button');
    edge.type = 'button';
    edge.id = 'nav-edge';
    edge.setAttribute('aria-label', 'Open navigation');
    edge.setAttribute('aria-controls', header.id);
    header.before(edge);
    let pinned = false;
    try { pinned = localStorage.getItem('inboxtend-nav-pinned') === 'true'; } catch (_) {}
    let open = false, hideTimer;
    for (const item of nav.querySelectorAll('a, button')) {
      const label = item.textContent.trim();
      if (label) { item.setAttribute('aria-label', label); item.title = label; }
    }
    const paint = () => {
      const mobile = smallScreen.matches;
      document.body.classList.toggle('nav-pinned', !mobile && pinned);
      document.body.classList.toggle('nav-open', open);
      header.inert = !mobile && !pinned && !open;
      edge.hidden = mobile || pinned;
      edge.setAttribute('aria-expanded', String(open));
      nav.inert = mobile && !open;
      navBackdrop.hidden = !mobile || !open;
      navToggle.removeAttribute(mobile ? 'aria-pressed' : 'aria-expanded');
      navToggle.setAttribute(mobile ? 'aria-expanded' : 'aria-pressed', String(mobile ? open : pinned));
      navToggle.title = mobile ? (open ? 'Close navigation' : 'Open navigation')
        : (pinned ? 'Auto-hide navigation' : 'Pin navigation');
      navToggle.setAttribute('aria-label', navToggle.title);
      navToggle.querySelector('i').className = 'fa-solid ' + (mobile ? (open ? 'fa-xmark' : 'fa-bars')
        : (pinned ? 'fa-angles-left' : 'fa-thumbtack'));
    };
    const reveal = () => {
      clearTimeout(hideTimer);
      if (smallScreen.matches || pinned || open) return;
      open = true;
      paint();
    };
    const close = () => {
      clearTimeout(hideTimer);
      open = false;
      paint();
    };
    const scheduleHide = () => {
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => {
        if (!smallScreen.matches && !header.matches(':hover, :focus-within') && !edge.matches(':hover')) close();
      }, 260);
    };
    edge.addEventListener('pointermove', event => {
      if (event.pointerType !== 'touch' && !event.buttons) reveal();
    });
    edge.addEventListener('pointerleave', scheduleHide);
    edge.addEventListener('click', () => { reveal(); navToggle.focus({preventScroll:true}); });
    edge.addEventListener('focus', () => { if (edge.matches(':focus-visible')) reveal(); });
    header.addEventListener('pointerenter', () => clearTimeout(hideTimer));
    header.addEventListener('pointerleave', scheduleHide);
    header.addEventListener('focusout', scheduleHide);
    document.addEventListener('pointerdown', event => {
      if (open && !smallScreen.matches && !header.contains(event.target) && event.target !== edge) close();
    });
    navToggle.addEventListener('click', () => {
      if (smallScreen.matches) open = !open;
      else {
        pinned = !pinned;
        open = false;
        try { localStorage.setItem('inboxtend-nav-pinned', String(pinned)); } catch (_) {}
      }
      paint();
      if (smallScreen.matches && open) nav.querySelector('a, button')?.focus();
    });
    navBackdrop.addEventListener('click', () => { close(); navToggle.focus(); });
    nav.addEventListener('click', event => { if (event.target.closest('a')) close(); });
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !open) return;
      close();
      if (smallScreen.matches) navToggle.focus();
    });
    smallScreen.addEventListener('change', close);
    paint();
  }
  if (logout) logout.addEventListener('click', async () => {
    try { await sessionReady; await request('/api/auth/logout','POST',{}); location.assign('/login'); }
    catch (error) { notify('Sign out failed: ' + error.message, true); }
  });
});

// Attachment list shared by the Inbox reader and the single-mail page.
function formatBytes(n) {
  return n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
}
function renderAttachments(message) {
  if (!message.attachments.length) return null;
  const block = el('section', undefined, 'attachment-section');
  const heading = el('h5', undefined, 'attachment-heading');
  heading.append(icon('paperclip'), document.createTextNode(' Attachments (' + message.attachments.length + ')'));
  block.append(heading);
  for (const file of message.attachments) {
    const row = el('div', undefined, 'attachment-row');
    const meta = el('div', undefined, 'attachment-meta');
    const kind = file.mime_type.startsWith('image/') ? 'Image' : file.mime_type === 'application/pdf' ? 'PDF document' :
      (file.mime_type.startsWith('text/') || /\.(txt|csv)$/i.test(file.name)) ? 'Text document' : 'File';
    meta.append(el('strong', file.name || 'Unnamed attachment'), el('span', kind + ' · ' + formatBytes(file.size_bytes) +
      (file.stored ? '' : ' · not stored (' + (file.skipped_reason || 'unavailable') + ')'), 'meta'));
    row.append(meta);
    if (file.stored) {
      const base = '/api/connectors/gmail/messages/' + encodeURIComponent(message.id) + '/attachments/' + file.id;
      const download = el('a', 'Download', 'icon-button'); download.href = base; download.setAttribute('download', file.name); download.prepend(icon('download'));
      row.append(download);
      if (file.mime_type === 'text/plain' || file.mime_type === 'text/csv' || /\.(txt|csv)$/i.test(file.name)) {
        const preview = el('pre', 'Loading text preview…', 'attachment-preview');
        row.append(preview);
        request(base + '/preview').then(result => {
          const content = result.content || '';
          const short = content.length > 800;
          preview.textContent = short ? content.slice(0,800) + '\n…' : content || '(Empty text file)';
          if (short) {
            const expand = iconButton('eye', 'Show more');
            expand.addEventListener('click', () => {
              const open = expand.getAttribute('aria-expanded') === 'true';
              expand.setAttribute('aria-expanded',String(!open));
              expand.lastChild.textContent = open ? 'Show more' : 'Show less';
              preview.textContent = open ? content.slice(0,800) + '\n…' : content + (result.truncated ? '\n… (preview truncated)' : '');
            });
            row.append(expand);
          }
        }).catch(error => { preview.textContent = 'Preview unavailable: ' + error.message; });
      } else if (['image/png','image/jpeg','image/gif','image/webp'].includes(file.mime_type) && file.size_bytes <= 2 * 1024 * 1024) {
        row.append(turnableImage(file, base + '/thumbnail', base + '/rotate'));
      }
    } else {
      row.append(el('p', 'Preview unavailable because this file was not saved on the server.', 'meta'));
    }
    block.append(row);
  }
  block.append(el('p', 'Only plain text and verified raster images are previewed. Other files are downloads.', 'meta'));
  return block;
}

// A preview that can be turned in 90-degree steps. The turn is saved with the image, so it is upright next time.
function turnableImage(file, src, rotateUrl) {
  const box = el('div', undefined, 'turnable');
  const canvas = document.createElement('canvas');
  canvas.className = 'attachment-image';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'Preview of ' + file.name);
  const source = new Image();
  let turn = file.rotation || 0;
  const draw = () => {
    const sideways = turn % 180 !== 0;
    const scale = Math.min(1, 900 / Math.max(source.naturalWidth, source.naturalHeight));
    const w = Math.round(source.naturalWidth * scale), h = Math.round(source.naturalHeight * scale);
    canvas.width = sideways ? h : w; canvas.height = sideways ? w : h;
    const ctx = canvas.getContext('2d');
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate(turn * Math.PI / 180);
    ctx.drawImage(source, -w / 2, -h / 2, w, h);
  };
  source.addEventListener('load', draw);
  source.addEventListener('error', () => box.replaceWith(el('p', 'Preview unavailable.', 'meta')));
  source.src = src;
  const bar = el('div', undefined, 'turn-bar');
  for (const [name, text, step] of [['rotate-left', 'Rotate left', -90], ['rotate-right', 'Rotate right', 90]]) {
    const button = iconButton(name, text);
    button.addEventListener('click', async () => {
      const next = (turn + step + 360) % 360;
      button.disabled = true;
      try {
        await request(rotateUrl, 'POST', {rotation: next});
        turn = next; file.rotation = next; draw();
      } catch (error) { notify(error.message, true); }
      button.disabled = false;
    });
    bar.append(button);
  }
  box.append(canvas, bar);
  return box;
}
