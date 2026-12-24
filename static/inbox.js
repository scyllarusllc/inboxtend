'use strict';
const list = document.getElementById('messages');
const detail = document.getElementById('detail');
const relatedMessages = document.getElementById('related-messages');
const draft = document.getElementById('draft');
let messages = [], selectedId = null, folder = 'inbox', view = 'people', groups = [], currentGroup = null, gmailWriteAccess = false;
const messageDetails = new Map();
function loadMessage(id) {
  const saved = messageDetails.get(id);
  if (saved && Date.now() - saved.at < 120000) return saved.promise;
  const promise = request('/api/connectors/gmail/messages/' + encodeURIComponent(id))
    .then(result => result.message)
    .catch(error => { messageDetails.delete(id); throw error; });
  messageDetails.set(id, {promise, at: Date.now()});
  if (messageDetails.size > 20) messageDetails.delete(messageDetails.keys().next().value);
  return promise;
}
// What the list shows: search words (Gmail-style operators work), two quick filters, and how many rows are drawn.
let flagsAttempted = false, topicsAttempted = false, websitesAttempted = false;
const websiteLink = document.getElementById('message-website-link');
const messageExtraInfo = document.getElementById('message-extra-info');
function clearWebsiteLink() { websiteLink.hidden = true; websiteLink.removeAttribute('href'); }
function showWebsiteLink(url) {
  clearWebsiteLink();
  if (!url) return;
  websiteLink.href = url;
  websiteLink.title = 'AI guess from links or sender domain in this email; website ownership was not verified.';
  websiteLink.hidden = false;
}
function directionMark(direction) {
  const sent = direction === 'sent';
  const label = sent ? 'Sent' : 'Received';
  const mark = el('span', undefined, 'mail-direction');
  mark.title = label;
  mark.append(icon(sent ? 'sent' : 'received'), el('span', label, 'sr-only'));
  return mark;
}
// Connected Gmail accounts (from the status) and the one the list is narrowed to ('' = all of them).
let accounts = [], accountFilter = sessionStorage.getItem('inboxtend-account') || '';
let searchText = '', onlyUnread = false, onlyAttachments = false, listLimit = 100, lastData = null, listRun = 0;
function bindMailToggle(button, panel, key, name) {
  let expanded = true, animation;
  try { expanded = localStorage.getItem(key) !== 'true'; } catch (_) { /* Default to expanded. */ }
  function update() {
    button.setAttribute('aria-expanded', String(expanded));
    button.title = (expanded ? 'Hide ' : 'Show ') + name;
    button.setAttribute('aria-label', button.title);
    panel.inert = !expanded;
  }
  panel.hidden = !expanded;
  update();
  function setExpanded(open) {
    if (expanded === open) return;
    expanded = open;
    update();
    try { localStorage.setItem(key, String(!open)); } catch (_) { /* Session only. */ }
    const height = panel.getBoundingClientRect().height;
    animation?.cancel();
    panel.hidden = false;
    if (!panel.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      panel.hidden = !open;
      return;
    }
    animation = panel.animate([
      {height: height + 'px', opacity: open ? 0 : 1, overflow: 'hidden'},
      {height: (open ? panel.scrollHeight : 0) + 'px', opacity: open ? 1 : 0, overflow: 'hidden'}
    ], {duration: 180, easing: 'ease-out'});
    animation.onfinish = () => { panel.hidden = !expanded; };
  }
  button.addEventListener('click', () => setExpanded(!expanded));
  return setExpanded;
}
const setFiltersOpen = bindMailToggle(document.getElementById('filter-toggle'),
  document.getElementById('mail-controls'), 'inboxtend-inbox-controls-collapsed', 'mail filters');
const unreadPreferenceKey = 'inboxtend-inbox-unread';
try { onlyUnread = localStorage.getItem(unreadPreferenceKey) === 'true'; } catch (_) { /* Storage may be unavailable. */ }
const PAGE = 100;
const filtersActive = () => searchText.trim() !== '' || onlyUnread || onlyAttachments;
function listUrl() {
  const q = new URLSearchParams({folder, view});
  if (searchText.trim()) q.set('q', searchText.trim());
  if (onlyUnread) q.set('unread', '1');
  if (onlyAttachments) q.set('attachments', '1');
  if (accountFilter) q.set('account', accountFilter);
  return '/api/connectors/gmail/messages?' + q;
}
// Read state reaches Gmail only if the user allowed it and the message's own account has the permission (`account` is optional).
const writesToGmail = account => gmailWriteAccess && userSettings.gmail_write_read && (!account || account.write);
const translationPanel = document.getElementById('translation-panel');
const translationBox = document.getElementById('translation');
const translationCaption = document.getElementById('translation-caption');
function clearTranslation() {
  translationBox.replaceChildren('Choose a message to see its translation.');
  translationCaption.textContent = '';
  translationPanel.hidden = true;   // It sits under the message, so there is nothing to show until one is open.
}
// The translation beside the message uses offline language packs; saved translations are reused on reopening.
async function showTranslation(id, force = false) {
  const language = userSettings.translate_language;
  translationPanel.hidden = false;
  translationCaption.textContent = language;
  if (!language) { const fix = el('a', 'Settings → Translation', 'underline'); fix.href = '/user/settings#translation-settings'; const line = el('p', 'Choose the language to translate into in ', 'meta'); line.append(fix, '.'); translationBox.replaceChildren(line); return; }
  translationBox.replaceChildren(el('p', 'Translating locally… the result will be saved for next time.', 'meta'));
  let result;
  try { result = (await request('/api/translate', 'POST', {id, force})).translation; }
  catch (error) {
    if (selectedId !== id) return;
    const retry = iconButton('refresh', 'Try again');
    retry.addEventListener('click', () => showTranslation(id));
    const parts = [el('p', error.message, 'error')];
    if (/Settings → Translation|language pack|Settings page/i.test(error.message)) {   // Point straight at the fix.
      const fix = el('a', 'Open Settings → Translation', 'underline');
      fix.href = '/user/settings#translation-settings';
      const line = el('p'); line.append(fix); parts.push(line);
    }
    translationBox.replaceChildren(...parts, retry);
    return;
  }
  if (selectedId !== id) return;
  const nodes = [];
  if (result.already_in_language) {
    nodes.push(el('p', 'This message is already in ' + result.language + '; no translation was needed.', 'meta'));
  } else {
    if (result.subject) nodes.push(el('h3', result.subject));
    nodes.push(linkedText(result.body || '(No text content)', 'message-body'));  // Text only, never HTML; web addresses become links.
  }
  const when = new Date(result.created_at * 1000);
  const info = el('p', (result.source_language ? 'From ' + result.source_language + ' · ' : '') + 'translated by ' + result.provider +
    ' (' + result.model + ') · ' + (result.cached ? 'saved ' + formatWhen(when.getTime()) : 'just now'), 'meta');
  const again = iconButton('refresh', 'Retranslate');
  again.addEventListener('click', () => showTranslation(id, true));
  translationBox.replaceChildren(...nodes, info, again);
}
async function showProposal(messageId, prepared) {
  const m = messages.find(message => message.id === messageId);
  if (!m) return;
  const proposal = prepared || await request('/api/connectors/gmail/messages/' + encodeURIComponent(messageId) + '/proposal');
  if (selectedId !== messageId) return;
  for (const old of detail.querySelectorAll('.task-proposal')) old.remove();
  const form = el('form', undefined, 'task-proposal');
  form.append(el('h4', 'Review suggested task'), el('p', proposal.note, 'meta'));
  const scopeName = view === 'people' ? 'all saved mail with this person' : view === 'threads' ? 'this conversation' : 'this message';
  const scopeCount = currentGroup?.messages.length || 1;
  form.append(el('p', 'Task source: ' + (view === 'messages' ? 'Message' : view === 'threads' ? 'Conversation' : 'People') +
    ' · ' + scopeCount + ' email' + (scopeCount === 1 ? '' : 's') + '. The task will copy the saved content and attachments from ' + scopeName +
    '. The suggested wording above is based on the open message; edit it for the full scope.', 'meta'));
  if (proposal.ai) {
    const box = el('div', undefined, 'ai-box');
    box.append(el('p', 'AI suggestion · confidence ' + proposal.ai.confidence + ' · ' + (proposal.ai.provider || 'AI') + ' · model: ' + proposal.ai.model, 'meta'));
    for (const quote of proposal.ai.evidence) box.append(el('blockquote', (quote.verified ? '✓ ' : '⚠ Not found word for word in the message: ') + quote.text, quote.verified ? '' : 'unverified'));
    if (!proposal.ai.evidence.length) box.append(el('p', proposal.ai.image_review ? 'Image contents cannot be quote-verified here; check the previews above.' : 'The AI gave no supporting quote.', 'meta'));
    if (proposal.ai.notes) box.append(el('p', 'Notes: ' + proposal.ai.notes, 'meta'));
    form.append(box);
  }
  const f = proposal.inferred;
  field(form, 'Title', 'title', f.title).required = true;
  field(form, 'Description', 'description', f.description, 'textarea');
  field(form, 'Owner (optional)', 'owner', f.owner || '');
  const priority = field(form, 'Priority', 'priority', f.priority, 'select');
  for (const value of ['low', 'medium', 'high']) {
    const option = el('option', value); option.value = value; priority.append(option);
  }
  priority.value = f.priority;
  field(form, 'Due date (YYYY-MM-DD, optional)', 'due_date', f.due_date);
  field(form, 'Due time (HH:MM, required with date)', 'due_time', f.due_time);
  field(form, 'Project', 'project_label', f.project_label);
  field(form, 'Customer label', 'customer_label', f.customer_label);
  const submit = el('button', 'Confirm and create local task', 'action');
  submit.type = 'submit';
  const feedback = el('p', '', 'meta');
  form.append(submit, feedback);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    submit.disabled = true;
    const data = Object.fromEntries(new FormData(form).entries());
    data.message_id = messageId;
    data.scope = view;
    if (accountFilter) data.account_id = Number(accountFilter);
    if (proposal.ai) data.ai_assisted = true;
    data.due_date = data.due_date.trim() || null;
    data.due_time = data.due_time.trim() || null;
    data.due_timezone = f.due_timezone || userSettings.timezone;
    try {
      const created = await request('/api/tasks', 'POST', data);
      location.assign('/user/task/' + created.task.id);
    } catch (error) {
      feedback.textContent = error.message;
      submit.disabled = false;
    }
  });
  (detail.querySelector('.task-slot') || detail).append(form);
  form.scrollIntoView({behavior:'smooth',block:'nearest'});
}
// "Synced x of y" next to what Gmail itself reports, so it is clear how much of the mailbox is here.
function showTotals(state) {
  const line = document.getElementById('gmail-counts'), remote = state.remote, n = value => Number(value).toLocaleString();
  if (!remote) { line.textContent = ''; return; }
  const part = (name, here, there) => there == null ? name + ' ' + n(here) : name + ' ' + n(here) + ' of ' + n(there) + (there ? ' (' + Math.min(100, Math.round(here * 100 / there)) + '%)' : '');
  const behind = (remote.inbox != null && state.counts.inbox < remote.inbox) || (remote.sent != null && state.counts.sent < remote.sent);
  line.textContent = (remote.all != null ? 'Your Gmail holds ' + n(remote.all) + ' messages in total. ' : '') +
    'Synced here: ' + part('Inbox', state.counts.inbox, remote.inbox) + ' · ' + part('Sent', state.counts.sent, remote.sent) + '.' +
    (behind ? ' Each folder keeps its ' + n(state.sync_limit) + ' most recent messages; raise “Messages per folder” in Settings to sync more.' : ' Everything in these folders is synced.');
}
let shownCounts = null;
function showCounts(counts) {
  shownCounts = {...counts};
  folderInbox.textContent = 'Inbox (' + counts.inbox + (counts.unread ? ' · ' + counts.unread + ' unread' : '') + ')';
  folderSent.textContent = 'Sent (' + counts.sent + ')';
}
const pendingRead = new Map();
const readVersion = new Map();
const heldReadGroups = new Map();
const heldReadMessages = new Map();
const clearHeldReadGroups = () => { heldReadGroups.clear(); heldReadMessages.clear(); };
function updateReadLocally(id, unread) {
  const previous = readState.get(id);
  readState.set(id, unread);
  for (const m of messages) if (m.id === id) m.unread = unread;
  for (const g of groups) g.unread_count = g.messages.filter(m => m.unread).length;
  if (onlyUnread) for (const g of groups) {
    if (g.messages.some(m => m.id === id)) {
      if (g.unread_count) heldReadGroups.delete(g.id);
      else heldReadGroups.set(g.id, g);
    }
  }
  if (onlyUnread && !groups.length) {
    const message = messages.find(m => m.id === id);
    if (unread) heldReadMessages.delete(id);
    else if (message) heldReadMessages.set(id, message);
  }
  if (previous !== undefined && previous !== unread && lastData?.unread_in_view != null) {
    lastData.unread_in_view = Math.max(0, lastData.unread_in_view + (unread ? 1 : -1));
    showMarkAll(lastData);
  }
  if (previous !== undefined && previous !== unread && shownCounts) showCounts({...shownCounts, unread: Math.max(0, shownCounts.unread + (unread ? 1 : -1))});
  paintRead();
  if (!groups.length) {
    const row = [...list.querySelectorAll('button.message')].find(button => button.dataset.id === id);
    row?.classList.toggle('unread', unread);
    row?.classList.toggle('read-dimmed', onlyUnread && !unread);
    return;
  }
  const group = groups.find(g => g.messages.some(m => m.id === id));
  if (!group) return;
  const row = [...list.querySelectorAll('.row-wrap')].find(w => w.querySelector('.message')?.dataset.id === group.id);
  if (!row) return;
  const button = row.querySelector('.message');
  button.classList.toggle('unread', group.unread_count > 0);
  const badge = button.querySelector('.count-badge');
  if (badge) {
    badge.textContent = group.unread_count ? group.unread_count + '/' + group.count : String(group.count);
    badge.classList.toggle('unread-badge', group.unread_count > 0);
    badge.title = group.unread_count ? group.unread_count + ' unread of ' + group.count + ' messages' : group.count + ' messages';
  }
  const mark = row.querySelector('.row-read');
  if (mark) updateGroupReadButton(mark, group);
  if (onlyUnread && !group.unread_count && currentGroup?.id !== group.id && !pendingRead.has(id)) retireRow(row, group.id);
}
const retiringRows = new WeakSet();
function retireRow(row, groupId) {
  if (retiringRows.has(row)) return;
  retiringRows.add(row);
  const eligible = () => {
    const group = groups.find(g => g.id === groupId);
    return row.isConnected && group && !group.unread_count && currentGroup?.id !== groupId && view === 'people' && onlyUnread;
  };
  setTimeout(() => {
    if (eligible()) row.classList.add('read-dimmed');
    retiringRows.delete(row);
  }, userSettings.unread_dismiss_delay_ms ?? 1000);
}
function settleReadUi(id) {
  if (view !== 'people' || !onlyUnread) return;
  const group = groups.find(g => g.messages.some(m => m.id === id));
  if (!group || group.unread_count || currentGroup?.id === group.id) return;
  const row = [...list.querySelectorAll('.row-wrap')].find(w => w.querySelector('.message')?.dataset.id === group.id);
  if (row) retireRow(row, group.id);
}
// Update the current row immediately; a failed save restores its previous state.
async function setRead(id, markRead, undoable=true) {
  if (pendingRead.has(id)) return pendingRead.get(id);
  const before = readState.get(id) ?? messages.find(m => m.id === id)?.unread ?? !markRead;
  const version = (readVersion.get(id) || 0) + 1;
  readVersion.set(id, version);
  pendingRead.set(id, !markRead);
  updateReadLocally(id, !markRead);
  try {
    const result = await request('/api/connectors/gmail/messages/' + encodeURIComponent(id) + '/read', 'POST', {read: markRead});
    if (result.gmail_error) notify('Saved here, but the mail server was not updated: ' + result.gmail_error, true);
    if (readVersion.get(id) === version) {
      pendingRead.delete(id);
      updateReadLocally(id, result.unread);
      settleReadUi(id);
      if (undoable && before !== result.unread) offerUndo(markRead ? 'Marked read' : 'Marked unread', () => setRead(id,!before,false));
    }
    request('/api/connectors/gmail/status').then(state => { const own = accountFilter ? (state.accounts || []).find(a => String(a.id) === accountFilter) : null; showCounts(own ? own.counts : state.counts); }).catch(() => {});
    return result.unread;
  } catch (error) {
    if (readVersion.get(id) === version) {
      pendingRead.delete(id);
      updateReadLocally(id, before);
    }
    throw error;
  }
}
async function selectMessage(id, restoring=false) {
  selectedId = id;
  clearWebsiteLink();
  detail.closest('.review-panel').scrollTop = 0;
  detailRead = null;
  const m = messages.find(message => message.id === id) || {id, subject: '', from: '', date: ''};
  for (const button of list.querySelectorAll('button.message')) {
    button.setAttribute('aria-pressed', String(button.dataset.id === (currentGroup ? currentGroup.id : id)));
  }
  draft.replaceChildren();
  relatedMessages.replaceChildren();
  if (window.innerWidth < 1024) detail.scrollIntoView({behavior: 'smooth', block: 'start'});   // One column: the message is below the list, so bring it into view.
  const preview = [el('h3', m.subject || '(No subject)'),
    el('div', (m.from || 'Unknown sender') + ' · ' + formatWhen(m.internal_date, m.date || 'No date'), 'meta')];
  if (m.snippet) preview.push(el('p', m.snippet, 'email-excerpt'));
  preview.push(el('p', m.has_full === false ? 'Fetching the full message from Gmail…' : 'Opening saved message…', 'meta'));
  detail.replaceChildren(...preview);
  let full;
  try { full = await loadMessage(id); }
  catch (error) {
    if (selectedId === id) { focusReading(false); detail.append(el('p', error.message, 'error')); }
    return;
  }
  if (selectedId !== id) return;
  if (readState.has(id)) full.unread = readState.get(id);
  showWebsiteLink(full.website);
  if (userSettings.translate_enabled) showTranslation(id);
  readState.set(full.id, full.unread);
  for (const t of full.thread) readState.set(t.id, t.unread);
  detailRead = {id, badge: null, toggle: null, items: []};
  const nameOf = value => (value || '').replace(/\s*<[^>]*>\s*/g, '').replace(/^"|"$/g, '').trim();
  const addressOf = value => ((value || '').match(/<([^>]+)>/) || [])[1] || '';
  const head = [el('h3', full.subject || '(No subject)', 'mail-subject')];
  const who = el('div', undefined, 'mail-from');
  who.append(directionMark(full.direction));
  const sender = el('strong', nameOf(full.from) || full.from || 'unknown'); sender.title = full.from || '';
  who.append(sender);
  if (addressOf(full.from) && nameOf(full.from)) who.append(el('span', '<' + addressOf(full.from) + '>', 'mail-addr'));
  who.append(el('span', '·'), el('span', formatWhen(full.internal_date, full.date || 'No date')), agoSpan(full.internal_date));
  const detailFlag = flagEl(full);
  if (detailFlag) who.append(detailFlag, el('span', countryName(full.country)));
  if (full.direction !== 'sent') { detailRead.badge = el('span', '', 'read-badge'); who.append(detailRead.badge); }
  head.push(who);
  // To, Cc and the account are one click away, like "to me" in Gmail.
  const owner = accounts.length > 1 ? accounts.find(a => a.id === full.account_id) : null;
  if (full.to || full.cc || owner) {
    const more = el('details', undefined, 'mail-to');
    more.append(el('summary', 'to ' + (nameOf(full.to) || full.to || 'me')));
    if (full.to) more.append(el('div', 'To ' + full.to, 'meta'));
    if (full.cc) more.append(el('div', 'Cc ' + full.cc, 'meta'));
    if (owner) { const line = el('div', undefined, 'meta account-line'); line.append(accountDot(owner.id), document.createTextNode('Account ' + accountName(owner))); more.append(line); }
    head.push(more);
  }
  const body = mailBodyView(full);
  const remoteNote = body.querySelector('.mail-view-note');
  const person = personCard(full.person, full);
  const archiveAction = full.direction !== 'sent' && full.sender_address
    ? archiveSenderButton(full, () => reloadList()) : null;
  const about = topicButtons(full.topics, code => { searchBox.value = 'topic:' + code; searchText = searchBox.value; reloadList(); window.scrollTo({top: 0, behavior: 'smooth'}); });
  if (full.important) { const banner = el('div', undefined, 'important-banner'); banner.append(icon('star'), document.createTextNode('Important')); banner.firstChild.classList.add('star-important'); head.unshift(banner); }
  let sendersBox = null;
  if (person || archiveAction) {
    sendersBox = el('details', undefined, 'sender-details');
    sendersBox.append(el('summary', 'About this sender'));
    if (person) sendersBox.append(person);
    if (archiveAction) {
      const actions = el('div', undefined, 'sender-actions');
      actions.append(archiveAction, el('p', 'Archives this sender’s current and future mail locally.', 'meta'));
      sendersBox.append(actions);
    }
  }
  detail.replaceChildren(body);
  const attachments = renderAttachments(full);
  if (currentGroup && currentGroup.kind === 'person' && currentGroup.messages.length > 1) {
    const all = el('section', undefined, 'conversation-thread');
    all.append(groupHeading('All messages with ' + currentGroup.title + ' · ' + currentGroup.messages.length, currentGroup.messages));
    for (const t of currentGroup.messages) {
      const item = el('button', undefined, 'message');
      item.type = 'button';
      item.setAttribute('aria-pressed', String(t.id === id));
      if (t.unread) item.className += ' unread';
      detailRead.items.push({id: t.id, node: item});
      const title = el('div', undefined, 'flex items-center gap-2');
      title.append(directionMark(t.direction), document.createTextNode(t.subject || '(No subject)'));
      item.append(title,
        el('div', formatWhen(t.internal_date, t.date || 'No date') + ' — ' + (t.snippet || ''), 'meta'));
      item.addEventListener('click', () => selectMessage(t.id));
      all.append(item);
    }
    relatedMessages.append(all);
  }
  if (full.thread.length > 1 && !(currentGroup && currentGroup.kind === 'person')) {
    const thread = el('section', undefined, 'conversation-thread');
    thread.append(groupHeading('Conversation · ' + full.thread.length + ' message(s)', full.thread));
    for (const t of full.thread) {
      const item = el('button', undefined, 'message');
      item.type = 'button';
      item.setAttribute('aria-pressed', String(t.id === id));
      if (t.unread) item.className += ' unread';
      detailRead.items.push({id: t.id, node: item});
      const title = el('div', undefined, 'flex items-center gap-2');
      title.append(directionMark(t.direction), document.createTextNode(t.direction === 'sent' ? 'To ' + (t.to || 'unknown') : 'From ' + (t.from || 'unknown')));
      item.append(title,
        el('div', formatWhen(t.internal_date, t.date || 'No date') + ' — ' + (t.snippet || ''), 'meta'));
      item.addEventListener('click', () => selectMessage(t.id));
      thread.append(item);
    }
    relatedMessages.append(thread);
  }
  const reply = iconButton('reply', 'Prepare an unsent reply draft');
  reply.className += ' action';
  reply.addEventListener('click', async () => {
    reply.disabled = true;
    try {
      const response = await request('/api/draft', 'POST', {id});
      if (selectedId === id) showReplyDraft(full, response.draft, 'Unsent draft');
    } catch (error) {
      if (selectedId === id) draft.replaceChildren(el('p', error.message, 'error'));
    } finally { reply.disabled = false; }
  });
  const propose = iconButton('sparkles', 'Suggest task');
  propose.addEventListener('click', async () => {
    propose.disabled = true;
    try { await showProposal(id); }
    catch (error) { if (selectedId === id) detail.append(el('p', error.message, 'error')); }
    finally { propose.disabled = false; }
  });
  const bar = el('div', undefined, 'action-bar');
  if (full.direction !== 'sent') bar.append(reply);
  bar.append(propose);
  if (full.direction !== 'sent' && full.sender_address) bar.append(...importantButtons(full, () => reloadList()));
  const manual = iconButton('plus', 'Create task manually');
  manual.addEventListener('click', async () => {
    manual.disabled = true;
    try {
      const base = await request('/api/connectors/gmail/messages/' + encodeURIComponent(id) + '/proposal');
      if (full.attachments.length) {
        base.inferred.title = 'Review ' + full.attachments.length + ' attachments';
        base.inferred.description = 'Review the attachments in this message and decide what follow-up is needed.';
      }
      base.note = 'Manual task: edit the fields after reviewing this message and its attachments.';
      await showProposal(id,base);
    } catch (error) { notify(error.message,true); }
    finally { manual.disabled = false; }
  });
  bar.append(manual);
  let note = null;
  if (full.direction !== 'sent') {
    const toggle = iconButton('check', 'Mark as read');
    detailRead.toggle = toggle;
    toggle.addEventListener('click', async () => {
      toggle.disabled = true;
      try { await setRead(id, readState.get(id) !== false); }  // Unread (or unknown) -> mark read; read -> mark unread.
      catch (error) { notify('Could not change the read state: ' + error.message, true); }
      toggle.disabled = false;
    });
    bar.append(toggle);
    const readOwner = accounts.find(a => a.id === full.account_id);
    note = el('p', readOwner?.provider === 'imap' ? 'Read and unread changes are also applied on the IMAP server.' : writesToGmail(readOwner) ? 'Read and unread changes are also applied in Gmail.' : 'Read and unread changes are kept in Inbox Tend only; Gmail is not changed.', 'meta mt-2');
  }
  const info = el('details', undefined, 'message-info');
  const infoSummary = el('summary');
  infoSummary.title = 'Show message details';
  infoSummary.append(el('span', full.subject || '(No subject)', 'message-info-title'));
  info.append(infoSummary);
  const infoPanel = el('div', undefined, 'message-info-panel');
  infoPanel.append(...head, ...(about ? [about] : []), ...(sendersBox ? [sendersBox] : []));
  messageExtraInfo.hidden = false;
  infoPanel.append(messageExtraInfo);
  if (remoteNote) infoPanel.append(remoteNote);
  info.append(infoPanel);
  const viewControls = body.querySelector('.mail-view-controls');
  viewControls.id = 'message-view-controls';
  const viewToggle = el('button');
  viewToggle.type = 'button';
  viewToggle.setAttribute('aria-controls', viewControls.id);
  const sliders = el('i', undefined, 'fa-solid fa-sliders fa-fw');
  sliders.setAttribute('aria-hidden', 'true');
  viewToggle.append(sliders);
  bindMailToggle(viewToggle, viewControls, 'inboxtend-message-controls-collapsed', 'reading controls');
  focusReading(preferFocus);
  bar.prepend(info, viewToggle, focusButton);
  bar.append(messageActions({...full, ...m}));
  iconToolbar(bar);
  detail.append(bar);
  if (note) { note.classList.add('read-note'); infoPanel.append(note); }
  const imageCount = full.attachments.filter(file => file.mime_type.startsWith('image/')).length;
  if (imageCount) {
    const choices = el('section',undefined,'image-task-choices');
    choices.append(el('h4',imageCount + ' image attachments · continue in Tasks'),
      el('p','Choose a starting goal. The task copies all saved mail and attachments in the current ' + view + ' view; you can translate and explain its images there.','meta'));
    for (const [intent,label] of [
      ['translate_images','Translate images to Chinese'],
      ['explain_images','Explain what the images mean'],
      ['review_images','Review images and plan follow-up']]) {
      const button = iconButton('plus',label);
      button.addEventListener('click',async () => {
        for (const choice of choices.querySelectorAll('button')) choice.disabled = true;
        try {
          const result = await request('/api/tasks/from-message','POST',{message_id:id,intent,scope:view,
            ...(accountFilter ? {account_id:Number(accountFilter)} : {})});
          location.assign('/user/task/' + result.task.id);
        } catch (error) {
          notify(error.message,true);
          for (const choice of choices.querySelectorAll('button')) choice.disabled = false;
        }
      });
      choices.append(button);
    }
    detail.append(choices);
  }
  // Opening a message marks it read. Shown as read at once; put back if the request fails.
  if (!restoring && full.unread && userSettings.mark_read_on_open && full.direction !== 'sent')
    setRead(id, true, false).catch(error => notify('Could not mark the message as read: ' + error.message, true));
  paintRead();
  if (userSettings.ai_enabled) {
    const ai = el('details', undefined, 'ai-details');
    const heading = el('summary'); heading.append(icon('ai'), ' AI assistant (' + aiProvider().name + ')');
    ai.append(heading, aiControls(id, full));
    detail.append(ai);
  }
  detail.append(el('div',undefined,'task-slot'));
  if (attachments) detail.append(attachments);
}
// The actions are an icon toolbar at the top of the message (names in the tooltips), like Gmail's.
function iconToolbar(bar) {
  const label = () => {
    for (const button of bar.querySelectorAll('button')) {
      const text = button.textContent.trim();
      if (!text) continue;
      button.setAttribute('aria-label', text);
      if (!button.title || button.dataset.autotitle === button.title) { button.title = text; button.dataset.autotitle = text; }
    }
  };
  label();
  new MutationObserver(label).observe(bar, {subtree: true, childList: true, characterData: true});
}
function aiControls(id, message) {
  const box = el('div', undefined, 'ai-actions');
  const title = el('h4'); title.append(icon('ai'), ' AI assistant (' + aiProvider().name + ')');
  box.append(title,
    el('p', 'Only your chosen text action sends this message’s text to ' + aiProvider().vendor + '. Image analysis is done from the task in Tasks.', 'meta'));
  const status = el('div', '', 'meta ai-status');
  const guidance = document.createElement('input');
  guidance.type = 'text'; guidance.maxLength = 500; guidance.className = 'ai-guidance';
  guidance.placeholder = 'Optional: what should the reply say?';
  const suggest = iconButton('sparkles', 'Suggest task from email text');
  const write = iconButton('sparkles', 'Draft reply with AI');
  const run = async (button, work) => {
    suggest.disabled = write.disabled = true;
    // The provider does not report progress, so the bar shows elapsed time against the time limit.
    const limit = userSettings.ai_timeout, began = Date.now();
    const label = el('span'), track = el('div', undefined, 'progress-track ai-progress'), fill = el('div', undefined, 'progress-fill');
    track.setAttribute('role', 'progressbar'); track.setAttribute('aria-valuemin', '0'); track.setAttribute('aria-valuemax', String(limit));
    track.append(fill);
    const tick = () => {
      const seconds = Math.min(limit, Math.floor((Date.now() - began) / 1000));
      label.textContent = 'Asking ' + aiProvider().name + '… ' + seconds + 's of up to ' + limit + 's';
      fill.style.width = Math.min(97, (Date.now() - began) / (limit * 10)) + '%';
      track.setAttribute('aria-valuenow', String(seconds));
    };
    tick(); status.replaceChildren(label, track);
    const timer = setInterval(tick, 250);
    try { await work(); status.textContent = ''; }
    catch (error) { status.textContent = error.message; }
    clearInterval(timer);
    suggest.disabled = write.disabled = false;
  };
  suggest.addEventListener('click', () => run(suggest, async () => {
    const result = await request('/api/ai/task', 'POST', {id});
    if (selectedId === id) await showProposal(id, result);
  }));
  write.addEventListener('click', () => run(write, async () => {
    const result = await request('/api/ai/reply', 'POST', {id, guidance: guidance.value});
    if (selectedId !== id) return;
    const copy = iconButton('copy', 'Copy');
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(result.draft); copy.lastChild.textContent = 'Copied'; } catch (_) { copy.lastChild.textContent = 'Copy failed'; }
    });
    showReplyDraft(message, result.draft, 'AI draft (not sent) — review and edit before using', copy);
  }));
  box.append(suggest, el('span', ' '));
  if (!message.direction || message.direction !== 'sent') box.append(guidance, el('span', ' '), write);
  box.append(status);
  return box;
}

function showReplyDraft(message, body, heading, ...extra) {
  const editor = el('textarea', undefined, 'reply-editor');
  editor.value = body;
  editor.rows = Math.max(8, Math.min(20, body.split('\n').length + 2));
  editor.maxLength = 20000;
  editor.setAttribute('aria-label', 'Reply text');
  const account = accounts.find(item => item.id === message.account_id);
  const send = iconButton('reply', 'Send reply');
  const status = el('p', '', 'meta');
  if (!account || account.provider !== 'gmail' || !account.write) {
    send.disabled = true;
    status.textContent = account?.provider === 'imap' ? 'Sending from IMAP is not configured.' : 'Allow Gmail write access for this account in Settings to send.';
  }
  send.addEventListener('click', async () => {
    if (!editor.value.trim()) { status.textContent = 'Write a reply before sending.'; return; }
    if (!confirm('Send this reply from ' + account.email + '?')) return;
    send.disabled = true;
    status.textContent = 'Sending…';
    try {
      await request('/api/reply/send', 'POST', {id: message.id, body: editor.value});
      status.textContent = 'Reply sent.';
      editor.readOnly = true;
      reloadList();
    } catch (error) {
      status.textContent = error.message;
      send.disabled = false;
    }
  });
  draft.replaceChildren(el('h4', heading), editor, ...extra, send, status);
}

// ---- search and filters
const searchBox = document.getElementById('mail-search');
// Used by the charts: show the mail behind a bar (a day, a sender or a topic).
window.inboxSearch = (query, wantFolder = 'inbox') => {
  if (folder !== wantFolder) {   // Same as pressing the folder tab, without its own reload.
    folder = wantFolder;
    folderInbox.setAttribute('aria-pressed', String(folder === 'inbox'));
    folderSent.setAttribute('aria-pressed', String(folder === 'sent'));
    selectedId = null; currentGroup = null; showViewState();
    detail.replaceChildren('Choose a message to see its details.'); draft.replaceChildren(); relatedMessages.replaceChildren(); clearTranslation(); clearWebsiteLink();
  }
  listLimit = PAGE;
  searchBox.value = query; searchText = query; clearTimeout(searchTimer); reloadList();
  document.getElementById('messages-heading').scrollIntoView({behavior: 'smooth', block: 'start'});
};
let searchTimer = null;
function updateFilterCount() {
  const query = searchText.replace(/(^|\s)is:important(?=\s|$)/ig, ' ');
  const count = [smartFolder.value, accountFilter, onlyUnread, onlyAttachments, query !== searchText, query.trim()].filter(Boolean).length;
  const badge = document.getElementById('active-filter-count');
  badge.hidden = !count;
  badge.textContent = String(count);
  const toggle = document.getElementById('filter-toggle');
  toggle.setAttribute('aria-description', count ? count + ' active filters' : '');
  syncImportantFilter();
}
async function reloadList() {
  setSelecting(false);
  updateFilterCount();
  const mine = ++listRun;
  clearHeldReadGroups();
  listLimit = PAGE;
  try {
    const data = await request(listUrl());
    if (mine === listRun) renderList(data);
  } catch (error) { document.getElementById('search-info').textContent = error.message; }
}
searchBox.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { searchText = searchBox.value; reloadList(); }, 250);
});
searchBox.addEventListener('keydown', event => {
  if (event.key === 'Escape') { searchBox.value = ''; searchText = ''; clearTimeout(searchTimer); reloadList(); searchBox.blur(); }
});
document.addEventListener('keydown', event => {   // "/" jumps to the search box, like Gmail.
  if (document.querySelector('dialog[open]')) return;
  const typing = event.target.isContentEditable || /^(input|textarea|select)$/i.test((event.target && event.target.tagName) || '');
  if (event.key === '/' && !typing && !event.ctrlKey && !event.metaKey && !event.altKey) { event.preventDefault(); setFiltersOpen(true); searchBox.focus(); }
});
const importantFilter = document.getElementById('filter-important');
const hasImportant = () => /(^|\s)is:important(\s|$)/i.test(searchBox.value);
const syncImportantFilter = () => importantFilter.setAttribute('aria-pressed', String(hasImportant()));
importantFilter.addEventListener('click', () => {
  searchBox.value = hasImportant() ? searchBox.value.replace(/(^|\s)is:important(?=\s|$)/ig, ' ').trim() : ('is:important ' + searchBox.value).trim();
  searchText = searchBox.value; syncImportantFilter(); reloadList();
});
searchBox.addEventListener('input', syncImportantFilter);
for (const [id, set] of [['filter-unread', v => { onlyUnread = v; try { localStorage.setItem(unreadPreferenceKey, String(v)); } catch (_) { /* Keep the current session usable. */ } }], ['filter-attachments', v => { onlyAttachments = v; }]]) {
  const button = document.getElementById(id);
  button.addEventListener('click', () => {
    const on = button.getAttribute('aria-pressed') !== 'true';
    button.setAttribute('aria-pressed', String(on)); set(on); reloadList();
  });
}
const viewButtons = {threads: document.getElementById('view-threads'), messages: document.getElementById('view-messages'), people: document.getElementById('view-people')};
function showViewState() {
  smartFolder.value = ['inbox','sent','archived'].includes(folder) ? '' : folder;
  folderArchived.setAttribute('aria-pressed', String(folder === 'archived'));
  bulkToggle.hidden = folder === 'sent';
  setSelecting(false);
  focusReading(false);
  for (const [name, button] of Object.entries(viewButtons)) button.setAttribute('aria-pressed', String(name === view));
  viewButtons.people.textContent = folder === 'sent' ? 'Recipients' : 'People';
}
function chooseView(next) {
  if (view === next) return;
  clearHeldReadGroups();
  view = next; currentGroup = null; selectedId = null; listLimit = PAGE;
  showViewState();
  detail.replaceChildren('Choose a message to see its details.'); draft.replaceChildren(); relatedMessages.replaceChildren(); clearTranslation(); clearWebsiteLink();
  userSettings.inbox_view = next;
  request('/api/settings', 'PATCH', {inbox_view: next}).catch(() => {});  // Remembered for next time.
  refreshGmail().catch(error => { gmailStatus.textContent = error.message; });
}
for (const [name, button] of Object.entries(viewButtons)) button.addEventListener('click', () => chooseView(name));
const folderInbox = document.getElementById('folder-inbox');
const folderArchived = document.getElementById('folder-archived');
const folderSent = document.getElementById('folder-sent');
function chooseFolder(next) {
  if (folder === next) return;
  clearHeldReadGroups();
  folder = next;
  folderInbox.setAttribute('aria-pressed', String(next === 'inbox'));
  folderSent.setAttribute('aria-pressed', String(next === 'sent'));
  selectedId = null; currentGroup = null; listLimit = PAGE;
  showViewState();
  detail.replaceChildren('Choose a message to see its details.'); draft.replaceChildren(); relatedMessages.replaceChildren(); clearTranslation(); clearWebsiteLink();
  refreshGmail().catch(error => { gmailStatus.textContent = error.message; });
}
folderArchived.addEventListener('click', () => chooseFolder('archived'));
folderInbox.addEventListener('click', () => chooseFolder('inbox'));
folderSent.addEventListener('click', () => chooseFolder('sent'));
const gmailStatus = document.getElementById('gmail-status');
document.getElementById('inbox-footer').hidden = false;
const mailFooterStatus = document.getElementById('mail-footer-status');
const gmailSyncProgress = document.getElementById('gmail-sync-progress');
const gmailRefresh = document.getElementById('gmail-refresh');
let refreshRun = 0;
// The one place the UI reads "unread" from. Whatever learns something new (the list reloading during a sync,
// the toggle button, opening a message) updates it and calls paintRead(), so the open message follows live.
const readState = new Map();
let detailRead = null;  // What the open message's panel shows: {id, badge, toggle, items: [{id, node}]}
function paintRead() {
  if (!detailRead) return;
  const unread = readState.get(detailRead.id);
  if (unread !== undefined) {
    if (detailRead.badge) { detailRead.badge.textContent = unread ? 'Unread' : 'Read'; detailRead.badge.className = 'read-badge ' + (unread ? 'is-unread' : 'is-read'); }
    if (detailRead.toggle) detailRead.toggle.lastChild.textContent = unread ? 'Mark as read' : 'Mark as unread';
  }
  for (const item of detailRead.items) if (readState.has(item.id)) item.node.className = readState.get(item.id) ? 'message unread' : 'message';
}
// With several accounts, a small coloured dot says which account a message belongs to (the colour follows the account's
// position in the list; the address is its tooltip and, in the open message, written out).
const accountName = account => account.email || 'Gmail account ' + account.id;
function accountDot(id) {
  const at = accounts.findIndex(a => a.id === id);
  if (at < 0) return null;
  const dot = el('span', undefined, 'account-dot');
  dot.dataset.slot = String(at % 6);
  dot.title = accountName(accounts[at]);
  return dot;
}
function accountDots(ids) {
  if (accounts.length < 2 || accountFilter) return [];
  return [...new Set(ids)].map(accountDot).filter(Boolean);
}
// A list row, two lines like Gmail's: who and when, then subject — snippet. Tags (count, paperclip, topic icons) sit at the ends.
const senderName = value => (value || '').replace(/\s*<[^>]*>\s*/g, '').replace(/^"|"$/g, '').trim() || value || '';
function rowLead(item) {
  const lead = el('span', undefined, 'row-lead');
  for (const dot of accountDots(item && item.messages ? item.messages.map(m => m.account_id) : [item && item.account_id])) lead.append(dot);
  const flag = flagEl(item);
  if (flag) lead.append(flag);
  if (item && (item.important || (item.messages || []).some(m => m.important))) { const star = icon('star'); star.classList.add('star-important'); star.title = 'Important'; lead.append(star); }
  return lead;
}
function fillRow(button, o) {
  const top = el('div', undefined, 'row-top');
  const lead = rowLead(o.item);
  if (lead.childNodes.length) top.append(lead);
  top.append(el('span', o.who, 'who'));
  if (o.badge) top.append(o.badge);
  if (o.attachments) { const clip = el('span', undefined, 'row-clip'); clip.append(icon('paperclip')); clip.title = o.attachments + ' attachment(s)'; top.append(clip); }
  top.append(agoSpan(o.ms, o.fallbackDate || 'No date'));
  const sub = el('div', undefined, 'row-sub');
  const text = el('span', undefined, 'row-text');
  text.append(el('span', o.subject || '(No subject)', 'subject-text'));
  if (o.snippet) text.append(el('span', ' — ' + o.snippet, 'snippet-text'));
  sub.append(text);
  const icons = topicIcons(o.topics);
  if (icons) sub.append(icons);
  button.append(top, sub);
  if (o.title) button.title = o.title;
}
function rowButton(key, pressed, unread = false) {
  const button = el('button', undefined, unread ? 'message unread' : 'message');
  button.dataset.id = key;
  button.setAttribute('aria-pressed', String(pressed));
  return button;
}
// "Mark all as read": everything unread that the list shows (the search, filters and account choice count), Inbox only.
const markAllButton = document.getElementById('mark-all-read');
function showMarkAll(data) {
  const unread = data.unread_in_view != null ? data.unread_in_view : messages.filter(m => m.unread).length;
  markAllButton.hidden = folder !== 'inbox' || unread === 0;
  markAllButton.lastChild.textContent = (filtersActive() ? 'Mark these as read' : 'Mark all as read') + ' (' + unread.toLocaleString() + ')';
}
markAllButton.addEventListener('click', async () => {
  const n = markAllButton.lastChild.textContent.match(/\(([\d,.\s]+)\)/);
  const writes = gmailWriteAccess && userSettings.gmail_write_read;
  const hasImap = accounts.some(a => a.provider === 'imap' && (!accountFilter || String(a.id) === accountFilter));
  if (!confirm('Mark ' + (n ? n[1] : 'all') + ' unread message(s) as read?\n\n' + (filtersActive() || accountFilter ? 'Only the messages in the current list are changed. ' : '') +
               (hasImap ? 'IMAP read flags will be updated. ' : '') + (writes ? 'This is also applied in Gmail for accounts that allow it.' : 'Gmail read flags are not changed.'))) return;
  markAllButton.disabled = true;
  try {
    const body = {folder, q: searchText.trim(), unread: onlyUnread, attachments: onlyAttachments};
    if (accountFilter) body.account_id = Number(accountFilter);
    const result = await request('/api/connectors/gmail/messages/read-all', 'POST', body);
    undoBatch(result.changed_ids,true);
    if (result.gmail_error) notify('Marked as read here, but a mail server was not fully updated: ' + result.gmail_error, true);
    else notify(result.marked + ' message(s) marked as read' + (result.gmail_changed || result.imap_changed ? ' (also on the mail server).' : '.'));
    await refreshGmail();
  } catch (error) { notify('Could not mark messages as read: ' + error.message, true); }
  markAllButton.disabled = false;
});
// The heading above a conversation or a person's messages ("All messages with Mercury · 3"), with a button that marks
// only those messages as read.
function groupHeading(text, items) {
  const head = el('div', undefined, 'thread-head');
  head.append(el('h4', text));
  if (folder === 'inbox' && items.some(t => readState.get(t.id) ?? t.unread)) {
    const mark = el('button', undefined, 'thread-read');
    mark.type = 'button';
    mark.append(icon('check-double'), document.createTextNode(' Mark all as read'));
    mark.addEventListener('click', () => markGroupRead(items.filter(t => readState.get(t.id) ?? t.unread).map(t => t.id), mark));
    head.append(mark);
  }
  return head;
}
async function markGroupRead(ids, mark) {
  mark.disabled = true;
  mark.hidden = true;
  const changed = [];
  try {
    for (const chunk of mailBatches(ids)) {
      const result = await request('/api/connectors/gmail/messages/read-all', 'POST', {ids:chunk});
      // Older servers only report a count. Reload for state and only undo confirmed IDs.
      if (Array.isArray(result.changed_ids)) changed.push(...result.changed_ids);
      if (result.gmail_error) throw new Error(result.gmail_error);
    }
  } catch (error) {
    notify('Could not finish updating read flags: ' + error.message, true);
  } finally {
    for (const id of changed) { updateReadLocally(id,false); settleReadUi(id); }
    undoBatch(changed,true);
    await reloadList();
    mark.hidden = changed.length === ids.length || ids.every(id => readState.get(id) === false);
    mark.disabled = false;
  }
}
// New mail while the page is open: remember which messages the list has shown for this folder and account, and make the
// ones that were not there before slide in. A changed folder, account or search starts over without any animation.
let knownKey = null, known = new Set();
const recent = new Map();   // id -> when its welcome animation is over, so a quick second redraw does not cut it short
function findFresh(all) {
  const key = folder + '|' + accountFilter + '|' + (filtersActive() ? 'filtered' : 'all');
  const ids = all.map(m => m.id);
  const fresh = new Set();
  if (key === knownKey && known.size) for (const id of ids) if (!known.has(id)) fresh.add(id);
  if (key !== knownKey) known = new Set();
  for (const id of ids) known.add(id);
  knownKey = key;
  if (fresh.size > 30) fresh.clear();   // A first sync brings in hundreds; that is not "something just arrived".
  const now = Date.now();
  for (const id of fresh) recent.set(id, now + 2500);
  for (const [id, until] of recent) if (until < now) recent.delete(id);
  if (fresh.size) {
    const unread = all.filter(m => fresh.has(m.id) && m.unread).length;
    notify(fresh.size + ' new message' + (fresh.size === 1 ? '' : 's') + (unread && unread !== fresh.size ? ' (' + unread + ' unread)' : ''));
  }
  return new Set(recent.keys());
}
function renderList(data) {
  scheduleWake(data.next_wake);
  renderedQuery = listUrl();
  bulkToggle.disabled = false;
  if (data.counts) showCounts(data.counts);
  const previous = selectedId;
  const scrollPanel = list.closest('.inbox-panel');
  const oldScrollTop = scrollPanel?.scrollTop || 0;
  const focusedId = list.contains(document.activeElement) ? document.activeElement.closest('button.message')?.dataset.id : null;
  const panelTop = scrollPanel?.getBoundingClientRect().top || 0;
  const anchor = [...list.querySelectorAll('button.message')].find(row => row.getBoundingClientRect().bottom > panelTop + 4);
  const anchorId = anchor?.dataset.id;
  const anchorTop = anchor?.getBoundingClientRect().top;
  const content = document.createDocumentFragment();
  groups = data.groups || [];
  if (data.groups && onlyUnread) {
    const visible = new Set(groups.map(g => g.id));
    for (const [id, group] of heldReadGroups) if (!visible.has(id)) groups.push(group);
    groups.sort((a, b) => Number(!!b.pinned)-Number(!!a.pinned) || b.last.internal_date - a.last.internal_date);
  }
  if (data.groups && view === 'people' && onlyUnread && currentGroup && selectedId && !groups.some(g => g.id === currentGroup.id))
    groups = [...groups, currentGroup].sort((a, b) => Number(!!b.pinned)-Number(!!a.pinned) || b.last.internal_date - a.last.internal_date);
  messages = data.groups ? groups.flatMap(g => g.messages) : data.messages;
  if (!data.groups && onlyUnread) {
    const visible = new Set(messages.map(m => m.id));
    for (const [id, message] of heldReadMessages) if (!visible.has(id)) messages.push(message);
    messages.sort((a, b) => Number(!!b.pinned)-Number(!!a.pinned) || b.internal_date - a.internal_date);
  }
  for (const m of messages) {
    if (pendingRead.has(m.id)) m.unread = pendingRead.get(m.id);
    readState.set(m.id, m.unread);
  }
  for (const g of groups) g.unread_count = g.messages.filter(m => m.unread).length;
  paintRead();
  if (!messages.some(m => m.id === previous)) {
    focusReading(false);
    selectedId = null; currentGroup = null;
    detail.replaceChildren('Choose a message to see its details.'); draft.replaceChildren(); relatedMessages.replaceChildren(); clearTranslation(); clearWebsiteLink();
  } else if (currentGroup) {
    currentGroup = groups.find(g => g.id === currentGroup.id) || null;  // Fresh data for the open group.
  }
  const actions = detail.querySelector('.message-actions');
  const opened = messages.find(m => m.id === selectedId);
  if (actions && opened) actions.replaceWith(messageActions(opened));
  lastData = data;
  const fresh = findFresh(messages);
  showMarkAll(data);
  const items = data.groups ? groups : messages;
  const noun = view === 'threads' ? 'conversation' : view === 'people' ? 'person' : 'message';
  const info = document.getElementById('search-info');
  info.textContent = filtersActive() ? (items.length ? items.length.toLocaleString() + ' ' + (noun === 'person' ? (items.length === 1 ? 'person' : 'people') : noun + (items.length === 1 ? '' : 's')) + ' match.' : 'No matches.') : '';
  if (!items.length) {
    setSelecting(false);
    list.textContent = filtersActive() ? 'Nothing matches your search.' : 'No messages in this folder.';
    return;
  }
  const openKey = data.groups ? (currentGroup && currentGroup.id) : selectedId;
  const openAt = items.findIndex(x => x.id === openKey);
  if (openAt >= listLimit) listLimit = Math.ceil((openAt + 1) / PAGE) * PAGE;   // Never hide the row that is open.
  const shown = items.slice(0, listLimit);
  // Rows are newest first, so each age forms one block; a coloured heading opens it.
  const ageOfItem = x => x.pinned ? 'pinned' : ageOf(data.groups ? x.last.internal_date : x.internal_date);
  const perAge = {pinned:0, today: 0, yesterday: 0, earlier: 0};
  for (const x of items) perAge[ageOfItem(x)]++;
  const AGE_LABEL = {pinned:'Pinned', today: 'Today', yesterday: 'Yesterday', earlier: 'Earlier'};
  let blockAge = null;
  const openBlock = (age, button) => {
    if (age !== blockAge) {
      const heading = el('h4', undefined, 'date-heading');
      heading.dataset.age = age;
      heading.append(el('span', AGE_LABEL[age]), el('span', String(perAge[age])));
      content.append(heading);
      blockAge = age;
    }
    button.dataset.age = age;
  };
  if (!data.groups) {
    for (const m of shown) {
      const button = rowButton(m.id, m.id === selectedId, m.unread);
      if (onlyUnread && heldReadMessages.has(m.id) && !m.unread) button.classList.add('read-dimmed');
      if (m.important) button.classList.add('important');
      if (fresh.has(m.id)) button.classList.add('fresh');
      openBlock(ageOfItem(m), button);
      fillRow(button, {item: m, who: folder === 'sent' ? 'To ' + senderName(m.to || 'unknown') : senderName(m.from || 'Unknown sender'), subject: m.subject,
        snippet: m.snippet, ms: m.internal_date, fallbackDate: m.date, topics: m.topics, attachments: m.attachment_count});
      button.addEventListener('click', () => { currentGroup = null; selectMessage(m.id); });
      const wrap = el('div', undefined, 'row-wrap');
      wrap.append(button);
      rowSignals(wrap,m);
      addSelection(wrap, [m], m.subject || '(No subject)');
      content.append(wrap);
    }
  } else {
    for (const g of shown) {
      const button = rowButton(g.id, currentGroup && g.id === currentGroup.id, g.unread_count > 0);
      if (g.messages.some(m => m.important)) button.classList.add('important');
      if (g.messages.some(m => fresh.has(m.id))) button.classList.add('fresh');
      openBlock(ageOfItem(g), button);
      const last = g.last;
      let badge = null;
      if (g.count > 1) {
        badge = el('span', g.unread_count ? g.unread_count + '/' + g.count : String(g.count), g.unread_count ? 'count-badge unread-badge' : 'count-badge');
        badge.title = g.unread_count ? g.unread_count + ' unread of ' + g.count + ' messages' : g.count + ' messages';
        if (filtersActive() && g.matches) badge.title += ' · ' + g.matches + ' match';
      }
      const person = g.kind === 'person' && userSettings.flags_enabled ? g.person : null;
      const card = person ? [person.role, person.company, person.city].filter(Boolean).join(' · ') : '';
      const who = g.kind === 'person' ? (g.title || g.address || 'Unknown') : ((g.participants || []).map(senderName).join(', ') || 'Unknown');
      fillRow(button, {item: g, who, badge, subject: g.kind === 'person' ? last.subject : g.title,
        snippet: (last.direction === 'sent' ? 'You: ' : '') + (last.snippet || ''), ms: last.internal_date, fallbackDate: last.date,
        topics: g.topics, attachments: g.attachment_count, title: g.kind === 'person' ? [g.address, card].filter(Boolean).join(' · ') : ''});
      button.addEventListener('click', () => {
        const old = currentGroup;
        currentGroup = g;
        selectMessage(g.last.id);
        if (view === 'people' && onlyUnread && old && old.id !== g.id && !old.unread_count) {
          const previousRow = [...list.querySelectorAll('.row-wrap')].find(w => w.querySelector('.message')?.dataset.id === old.id);
          if (previousRow) retireRow(previousRow, old.id);
        }
      });
      const wrap = el('div', undefined, 'row-wrap');
      if (onlyUnread && heldReadGroups.has(g.id) && !g.unread_count && currentGroup?.id !== g.id) wrap.classList.add('read-dimmed');
      wrap.append(button);
      addSelection(wrap, g.messages, g.title);
      rowSignals(wrap,g.last,g);
      if (folder === 'inbox') {
        const mark = el('button', undefined, 'row-read');
        mark.type = 'button';
        mark.append(icon('check-double'));
        updateGroupReadButton(mark, g);
        mark.onclick = () => markGroupRead(groupUnreadIds(g), mark);
        wrap.append(mark);
      }
      content.append(wrap);
    }
  }
  if (items.length > shown.length) {
    const more = el('button', 'Show ' + Math.min(PAGE, items.length - shown.length) + ' more (' + (items.length - shown.length).toLocaleString() + ' left)', 'more-button');
    more.type = 'button';
    more.addEventListener('click', () => { listLimit += PAGE; renderList(lastData); });
    content.append(more);
  }
  const selected = selecting ? new Set(selectedMail()) : null;
  list.replaceChildren(content);
  if (selecting) {
    for (const box of selectionBoxes()) box.checked = !box.disabled && box.mailIds.every(id => selected.has(id));
    updateBulk();
  }
  if (scrollPanel) {
    scrollPanel.scrollTop = oldScrollTop;
    if (anchorId && anchorTop !== undefined) {
      const next = [...list.querySelectorAll('button.message')].find(row => row.dataset.id === anchorId);
      if (next) scrollPanel.scrollTop += next.getBoundingClientRect().top - anchorTop;
    }
  }
  if (focusedId) {
    const next = [...list.querySelectorAll('button.message')].find(row => row.dataset.id === focusedId);
    next?.focus({preventScroll: true});
  }
}
// The page normally shows the local SQLite copy. A sync runs on the server in the background
// (full messages and attachments take a while); this polls its progress and refreshes the list.
async function refreshGmail(startSync = false, afterFirstList = null) {
  const run = ++refreshRun;  // A newer refresh supersedes this one, so rows are never appended twice.
  let websitesWereRunning = false;
  if (startSync) {
    gmailRefresh.disabled = true;
    try { await request('/api/connectors/gmail/sync', 'POST', {}); }
    catch (error) { gmailRefresh.disabled = false; throw error; }
  }
  let lastSignature = null;
  // The saved mail list is local. Show it while the account-status request checks remote counts.
  const firstListRun = ++listRun;
  let firstListLoaded = false;
  const firstList = request(listUrl()).then(data => {
    if (run !== refreshRun || firstListRun !== listRun) return;
    renderList(data);
    firstListLoaded = true;
    afterFirstList?.();
  }).catch(error => {
    if (run === refreshRun) document.getElementById('search-info').textContent = error.message;
  });
  for (;;) {
    const state = await request('/api/connectors/gmail/status');
    if (run !== refreshRun) return;
    gmailRefresh.hidden = !state.connected || !state.configured;
    if (!state.connected) {
      gmailSyncProgress.hidden = true;
      mailFooterStatus.hidden = true;
      refreshRun++;  // Ignore a local-list response that arrives after disconnection was confirmed.
      const link = el('a', 'Settings → Gmail'); link.href = '/user/settings';
      if (state.configured) gmailStatus.replaceChildren('Gmail is not connected. Connect it in ', link, ' to see your mail.');
      else gmailStatus.replaceChildren('Gmail is not configured on this server (see docs/gmail-web.md). Details in ', link, '.');
      list.replaceChildren(el('p', 'No mail yet: connect Gmail in Settings.', 'meta'));
      detail.replaceChildren('Choose a message to see its details.'); draft.replaceChildren(); relatedMessages.replaceChildren(); clearTranslation(); clearWebsiteLink();
      focusReading(false);
      messages = []; selectedId = null; gmailRefresh.disabled = false;
      return;
    }
    accounts = state.accounts || [];
    showAccountFilter();
    const scoped = accountFilter ? accounts.find(a => String(a.id) === accountFilter) : null;
    const shown = scoped ? Object.assign({}, state, {counts: scoped.counts, remote: scoped.remote, stored: scoped.stored, last_sync: scoped.last_sync}) : state;   // The numbers follow the account filter.
    const sync = state.sync;
    if (!sync.running && accounts.some(a => !a.last_sync) && !sync.error && !startSync) {  // First visit after connecting an account.
      try { await request('/api/connectors/gmail/sync', 'POST', {}); } catch (error) { gmailStatus.textContent = error.message; }
      startSync = true; continue;
    }
    const guess = state.flags || {};
    if (userSettings.flags_enabled && guess.pending > 0 && !guess.running && !flagsAttempted) {   // Once per page load: a failing AI must not loop.
      flagsAttempted = true;
      try { await request('/api/flags/guess', 'POST', {}); } catch (error) { notify(error.message, true); }
      continue;
    }
    const labels = state.topics || {};
    if (userSettings.topics_enabled && labels.pending > 0 && !labels.running && !topicsAttempted) {   // Once per page load, like the flags.
      topicsAttempted = true;
      try { await request('/api/topics/guess', 'POST', {}); } catch (error) { notify(error.message, true); }
      continue;
    }
    const sites = state.websites || {};
    if (!sites.running && !sites.pending) websitesAttempted = false;
    if (websitesWereRunning && !sites.running && selectedId) {
      const opened = selectedId;
      request('/api/connectors/gmail/messages/' + encodeURIComponent(opened)).then(result => {
        if (selectedId === opened) showWebsiteLink(result.message.website);
      }).catch(() => {});
    }
    websitesWereRunning = Boolean(sites.running);
    if (userSettings.websites_enabled && sites.pending > 0 && !sites.running && !websitesAttempted) {
      websitesAttempted = true;
      try { await request('/api/websites/guess', 'POST', {}); } catch (error) { notify(error.message, true); }
      continue;
    }
    const busy = sync.running || guess.running || labels.running || sites.running;
    gmailRefresh.disabled = sync.running;
    // While a sync runs, fetch the list again only when its progress moved: a big mailbox is a big response.
    const signature = busy ? [sync.done, sync.failed, sync.total].join(':') : null;
    if (lastSignature === null) {
      await firstList;
      lastSignature = signature;
    }
    if (!firstListLoaded || (lastSignature !== null && signature !== lastSignature)) {
      const mine = ++listRun;
      const data = await request(listUrl());
      if (run !== refreshRun) return;
      if (mine === listRun) renderList(data);   // A newer search may already have drawn its own result.
      lastSignature = signature;
    }
    showCounts(shown.counts);
    showTotals(shown);
    gmailWriteAccess = state.write_access;
    mailFooterStatus.hidden = false;
    mailFooterStatus.textContent = (scoped ? accountName(scoped) : accounts.length + ' account' + (accounts.length === 1 ? '' : 's')) +
      ' · ' + Number(shown.stored || 0).toLocaleString() + ' emails' +
      (shown.last_sync ? ' · Synced ' + new Intl.DateTimeFormat(undefined, {timeZone: userSettings.timezone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'}).format(new Date(shown.last_sync * 1000)) : '');
    gmailStatus.textContent = (!sync.running && sync.error ? sync.error : '') +
      (guess.running ? ' Guessing countries… ' + guess.done + ' of ' + guess.total + ' senders.' : '') +
      (!guess.running && guess.error ? ' Sender details: ' + guess.error : '') +
      (labels.running ? ' Labelling topics… ' + labels.done + ' of ' + labels.total + ' messages.' : '') +
      (!labels.running && labels.error ? ' Topic icons: ' + labels.error : '') +
      (sites.running ? ' Finding likely websites… ' + sites.done + ' of ' + sites.total + ' messages.' : '') +
      (!sites.running && sites.error ? ' Website guesses: ' + sites.error : '');
    const imageCache = state.image_cache || {cached: 0, total: 0};
    gmailSyncProgress.hidden = !sync.running && !imageCache.total;
    gmailSyncProgress.textContent = (sync.running ? 'Sync ' + sync.done + '/' + sync.total : '') +
      (imageCache.total ? (sync.running ? ' · ' : '') + 'Images ' + imageCache.cached.toLocaleString() + '/' + imageCache.total.toLocaleString() : '');
    gmailSyncProgress.title = sync.rate_limited_s > 0 ? 'Gmail is limiting requests. Sync resumes in about ' + sync.rate_limited_s + ' seconds.' : '';
    if (!busy) { if (window.refreshStats) window.refreshStats(); return; }
    await new Promise(resolve => setTimeout(resolve, 2000));
    if (run !== refreshRun) return;
  }
}
// The account chooser appears only when there is more than one account to choose from.
const accountSelect = document.getElementById('account-filter');
function showAccountFilter() {
  if (accountFilter && !accounts.some(a => String(a.id) === accountFilter)) { accountFilter = ''; sessionStorage.removeItem('inboxtend-account'); }
  updateFilterCount();
  const wanted = ['', ...accounts.map(a => String(a.id))].join(',');
  if (accountSelect.dataset.options !== wanted) {
    accountSelect.dataset.options = wanted;
    accountSelect.replaceChildren(new Option('All accounts (' + accounts.length + ')', ''), ...accounts.map(a => new Option(accountName(a), String(a.id))));
  }
  accountSelect.value = accountFilter;
  document.getElementById('account-filter-label').hidden = accounts.length < 2;
}
accountSelect.addEventListener('change', () => {
  clearHeldReadGroups();
  setSelecting(false);
  accountFilter = accountSelect.value;
  updateFilterCount();
  if (accountFilter) sessionStorage.setItem('inboxtend-account', accountFilter); else sessionStorage.removeItem('inboxtend-account');
  listLimit = PAGE; selectedId = null; currentGroup = null;
  detail.replaceChildren('Choose a message to see its details.'); draft.replaceChildren(); relatedMessages.replaceChildren(); clearTranslation(); clearWebsiteLink();
  refreshGmail().catch(error => { gmailStatus.textContent = error.message; });
});
gmailRefresh.addEventListener('click', async () => {
  clearHeldReadGroups();
  try { await refreshGmail(true); } catch (error) { gmailStatus.textContent = error.message; }
});

// Reading layout
const grid = document.getElementById('inbox-grid');
const divider = document.getElementById('mail-divider');
const widthKey = 'inboxtend-list-width';
function resizeList(px) {
  const max = Math.max(260, Math.floor(grid.clientWidth * 0.55));
  const width = Math.round(Math.min(max, Math.max(260, px)));
  grid.style.setProperty('--list-width', width + 'px');
  divider.setAttribute('aria-valuemax', max);
  divider.setAttribute('aria-valuenow', width);
}
function rememberWidth() {
  try { localStorage.setItem(widthKey, divider.getAttribute('aria-valuenow')); } catch (_) {}
}
function restoreWidth() {
  let width;
  try { width = Number(localStorage.getItem(widthKey)); } catch (_) {}
  resizeList(width || Math.min(320, innerWidth * 0.22));
}
restoreWidth();
window.addEventListener('resize', restoreWidth);
divider.addEventListener('pointerdown', e => {
  if (e.button === 0) divider.setPointerCapture(e.pointerId);
});
divider.addEventListener('pointermove', e => {
  if (divider.hasPointerCapture(e.pointerId)) resizeList(e.clientX - grid.getBoundingClientRect().left);
});
divider.addEventListener('lostpointercapture', rememberWidth);
divider.addEventListener('keydown', e => {
  if (!['ArrowLeft','ArrowRight'].includes(e.key)) return;
  e.preventDefault();
  resizeList(Number(divider.getAttribute('aria-valuenow')) + (e.key === 'ArrowLeft' ? -20 : 20));
  rememberWidth();
});
const translationDivider = document.getElementById('translation-divider');
const readingGrid = translationDivider.parentElement;
const shareKey = 'inboxtend-message-share';
function setMessageShare(value) {
  const share = Math.max(40, Math.min(60, Math.round(value)));
  readingGrid.style.setProperty('--message-share', share + '%');
  translationDivider.setAttribute('aria-valuenow', share);
  translationDivider.setAttribute('aria-valuetext', share + '% message, ' + (100 - share) + '% translation');
}
function saveMessageShare() {
  try { localStorage.setItem(shareKey, translationDivider.getAttribute('aria-valuenow')); } catch (_) {}
}
let savedShare;
try { savedShare = Number(localStorage.getItem(shareKey)); } catch (_) {}
setMessageShare(savedShare || 50);
translationDivider.addEventListener('pointerdown', e => {
  if (e.button === 0) translationDivider.setPointerCapture(e.pointerId);
});
translationDivider.addEventListener('pointermove', e => {
  if (!translationDivider.hasPointerCapture(e.pointerId)) return;
  const rect = readingGrid.getBoundingClientRect();
  if (rect.width) setMessageShare(100 * (e.clientX - rect.left) / rect.width);
});
translationDivider.addEventListener('lostpointercapture', saveMessageShare);
translationDivider.addEventListener('keydown', e => {
  if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
  e.preventDefault();
  setMessageShare(Number(translationDivider.getAttribute('aria-valuenow')) + (e.key === 'ArrowLeft' ? -2 : 2));
  saveMessageShare();
});
const focusButton = el('button');
focusButton.type = 'button';
const focusIcon = el('i', undefined, 'fa-solid fa-expand fa-fw');
focusIcon.setAttribute('aria-hidden', 'true');
focusButton.append(focusIcon);
function focusReading(on) {
  grid.classList.toggle('focus-reading', on);
  focusButton.title = on ? 'Show mail list (Esc)' : 'Focus reading (J / K to navigate)';
  focusButton.setAttribute('aria-label', focusButton.title);
  focusIcon.className = 'fa-solid fa-fw ' + (on ? 'fa-compress' : 'fa-expand');
}
focusReading(false);
let preferFocus = false;
try { preferFocus = localStorage.getItem('inboxtend-focus-reading') === 'true'; } catch (_) {}
function setFocusPreference(on) {
  preferFocus = on;
  focusReading(on);
  try { localStorage.setItem('inboxtend-focus-reading', String(on)); } catch (_) {}
}
focusButton.addEventListener('click', () => setFocusPreference(!preferFocus));
document.addEventListener('keydown', event => {
  if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.target.isContentEditable ||
      event.target.closest?.('input,textarea,select,[role="textbox"],dialog') || document.querySelector('dialog[open]')) return;
  if ((event.key === 'Escape' || event.key === '/') && preferFocus) setFocusPreference(false);
  const key = event.key.toLowerCase();
  if (selecting) return;
  if (key !== 'j' && key !== 'k') return;
  event.preventDefault();
  const order = groups.length ? groups.flatMap(g => g.messages.map(m => ({id:m.id, group:g, matches:m.matches_filter}))) :
    messages.map(m => ({id:m.id, group:null}));
  const index = order.findIndex(item => item.id === selectedId);
  const direction = key === 'j' ? 1 : -1;
  let target = index < 0 ? 0 : index + direction;
  while (order[target]?.matches === false) target += direction;
  const next = order[target];
  if (!next) return;
  currentGroup = next.group;
  const position = currentGroup ? groups.indexOf(currentGroup) : order.indexOf(next);
  if (position >= listLimit) {
    listLimit = Math.ceil((position + 1) / PAGE) * PAGE;
    renderList(lastData);
    currentGroup = next.group;
  }
  selectMessage(next.id);
  if (innerWidth >= 1024) list.querySelector('button.message[aria-pressed="true"]')?.scrollIntoView({block:'nearest'});
});

// A selection covers matching mail only, even when a group includes sent replies.
const bulk = document.getElementById('bulk-mail');
const bulkToggle = document.getElementById('bulk-toggle');
const bulkRead = document.getElementById('bulk-read');
const bulkArchive = document.getElementById('bulk-archive');
const bulkAll = document.getElementById('bulk-all');
let selecting = false, busy = false, renderedQuery = '';
bulkToggle.disabled = true;
function selectionBoxes() { return [...list.querySelectorAll('.mail-check')]; }
function selectedMail() {
  return [...new Set(selectionBoxes().filter(box => box.checked).flatMap(box => box.mailIds))];
}
function updateBulk() {
  const ids = selectedMail();
  const boxes = selectionBoxes().filter(box => !box.disabled);
  bulkAll.checked = !!boxes.length && boxes.every(box => box.checked);
  bulkAll.indeterminate = !!ids.length && !bulkAll.checked;
  bulk.disabled = busy;
  bulkRead.disabled = bulkArchive.disabled = !ids.length;
  bulkRead.hidden = folder === 'archived';
  bulkArchive.textContent = folder === 'archived' ? 'Restore' : 'Archive';
  document.getElementById('bulk-count').textContent = ids.length + ' selected';
}
function setSelecting(on) {
  selecting = on;
  list.classList.toggle('selecting', on);
  bulk.hidden = !on;
  bulkToggle.textContent = on ? 'Cancel' : 'Select';
  if (!on) for (const box of selectionBoxes()) box.checked = false;
  updateBulk();
}
function addSelection(wrap, items, label) {
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.className = 'mail-check';
  box.mailIds = items.filter(m => m.matches_filter !== false).map(m => m.id);
  box.disabled = !box.mailIds.length;
  box.setAttribute('aria-label', 'Select ' + box.mailIds.length + ' messages: ' + label);
  box.addEventListener('change', updateBulk);
  wrap.prepend(box);
}
bulkToggle.onclick = () => {
  if (renderedQuery !== listUrl()) return notify('Wait for the updated list.', true);
  setSelecting(!selecting);
};
bulkAll.onchange = () => {
  for (const box of selectionBoxes()) if (!box.disabled) box.checked = bulkAll.checked;
  updateBulk();
};
async function applyBulk(read) {
  const ids = selectedMail();
  if (!ids.length || busy || !selecting || renderedQuery !== listUrl()) return;
  const archived = folder !== 'archived';
  if (!read && archived && !confirm('Archive up to ' + ids.length + ' messages in Inbox Tend only? Important mail stays in Inbox.')) return;
  busy = true;
  updateBulk();
  let changed = 0;
  const changedIds = [];
  try {
    for (const chunk of mailBatches(ids)) {
      const result = await request('/api/connectors/gmail/messages/' + (read ? 'read-all' : 'archive'),
        'POST', read ? {ids:chunk} : {ids:chunk, archived, include_ids:true});
      changedIds.push(...(result.changed_ids || []));
      changed += read ? result.marked : result.changed;
      if (result.gmail_error) throw new Error(result.gmail_error);
    }
    notify(changed + (read ? ' marked as read.' : archived ? ' archived locally. Important mail stays in Inbox.' : ' restored.'));
  } catch (error) { notify(changed + ' updated. ' + error.message, true); }
  finally {
    undoBatch(changedIds,read,archived);
    busy = false;
    setSelecting(false);
    clearHeldReadGroups();
    currentGroup = null;
    await refreshGmail().catch(error => notify(error.message, true));
  }
}
bulkRead.onclick = () => applyBulk(true);
bulkArchive.onclick = () => applyBulk(false);

// Saved searches are local to the signed-in user on this browser.
function setupSearches(username) {
  if (!username) return;
  const key = 'inboxtend-searches:' + username;
  const menu = document.getElementById('saved-searches');
  const remove = document.getElementById('delete-search');
  let saved = [];
  try {
    const entries = JSON.parse(localStorage.getItem(key));
    if (Array.isArray(entries)) saved = entries.filter(item => item && typeof item.name === 'string' &&
      typeof item.query === 'string' && ['inbox','sent','archived',...Array.from(smartFolder.options,o=>o.value)].includes(item.folder) &&
      ['messages','people','threads'].includes(item.view));
  } catch (_) {}
  function draw() {
    menu.replaceChildren(new Option('Saved searches', ''), ...saved.map((s,i) => new Option(s.name, i)));
    remove.disabled = true;
  }
  function store(next) {
    try { localStorage.setItem(key, JSON.stringify(next)); }
    catch (_) { notify('Browser storage unavailable.', true); return; }
    saved = next;
    draw();
  }
  draw();
  document.getElementById('save-search').onclick = () => {
    const name = prompt('Name this search and its filters', searchBox.value)?.trim();
    if (!name) return;
    if (saved.some(s => s.name === name) && !confirm('Replace this saved search?')) return;
    store([...saved.filter(s => s.name !== name), {name, query:searchBox.value, folder, view,
      account:accountFilter, unread:onlyUnread, attachments:onlyAttachments}]);
  };
  remove.onclick = () => {
    if (menu.value && confirm('Delete this saved search?')) store(saved.filter((_,i) => i !== Number(menu.value)));
  };
  menu.onchange = () => {
    remove.disabled = !menu.value;
    if (!menu.value) return;
    const s = saved[Number(menu.value)];
    if (s.account && !accounts.some(a => String(a.id) === s.account)) {
      notify('The saved mail account is unavailable.', true);
      return;
    }
    clearTimeout(searchTimer);
    accountFilter = accountSelect.value = s.account || '';
    sessionStorage.setItem('inboxtend-account', accountFilter);
    onlyUnread = !!s.unread;
    onlyAttachments = !!s.attachments;
    document.getElementById('filter-unread').setAttribute('aria-pressed', String(onlyUnread));
    document.getElementById('filter-attachments').setAttribute('aria-pressed', String(onlyAttachments));
    try { localStorage.setItem(unreadPreferenceKey, String(onlyUnread)); } catch (_) {}
    currentGroup = null;
    view = s.view;
    showViewState();
    window.inboxSearch(s.query, s.folder);

  };
}

// Local inbox actions. Keep Undo independent of activity and sync notifications.
const undoPanel = document.getElementById('mail-undo');
function offerUndo(label, revert) {
  const button = el('button', 'Undo');
  button.type = 'button';
  flyToast(undoPanel, label, 15000, button);
  button.onclick = async () => {
    clearToast(undoPanel);
    try {
      await revert();
      currentGroup = null;
      clearHeldReadGroups();
      await reloadList();
    } catch (e) { notify(e.message, true); }
  };
}
// Allow room for the request metadata under the 16 KiB API limit.
function* mailBatches(ids) {
  const encoder = new TextEncoder();
  let chunk = [], bytes = 0;
  for (const id of ids) {
    const size = encoder.encode(JSON.stringify(id)).length + 1;
    if (chunk.length === 1000 || bytes + size > 16000) {
      yield chunk;
      chunk = [];
      bytes = 0;
    }
    chunk.push(id);
    bytes += size;
  }
  if (chunk.length) yield chunk;
}
function undoBatch(ids, read, archived) {
  if (!ids?.length) return;
  const label = read ? ' marked read' : archived ? ' archived' : ' restored';
  offerUndo(ids.length + label, async () => {
    for (const chunk of mailBatches(ids)) {
      const result = await request('/api/connectors/gmail/messages/' + (read ? 'read-all' : 'archive'),
        'POST', read ? {ids:chunk, unread:true} : {ids:chunk, archived:!archived});
      if (result.gmail_error) notify(result.gmail_error, true);
    }
  });
}
async function changeMail(id, field, value, label) {
  const result = await request('/api/inbox/action','POST',{id,field,value});
  messageDetails.delete(id);
  offerUndo(label, () => request('/api/inbox/action','POST',{id,field,
    value:field === 'snooze_until' && result.previous <= Date.now()/1000 ? 0 : result.previous}));
  if (field === 'snooze_until') currentGroup = null;
  await reloadList();
}
const snoozeDialog = document.getElementById('snooze-dialog');
const wakeTime = document.getElementById('wake-time');
function snooze(m) {
  if (m.snooze_until > Date.now()/1000) return changeMail(m.id,'snooze_until',0,'Returned to inbox');
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate()+1);
  tomorrow.setHours(9,0,0,0);
  wakeTime.value = new Date(tomorrow.getTime()-tomorrow.getTimezoneOffset()*60000).toISOString().slice(0,16);
  snoozeDialog.onclose = () => {
    const choice = snoozeDialog.returnValue;
    if (!choice) return;
    const at = choice === 'custom' ? new Date(wakeTime.value) : new Date(tomorrow);
    if (choice === 'week') at.setDate(at.getDate()+6);
    changeMail(m.id,'snooze_until',Math.floor(at.getTime()/1000),'Snoozed until ' + at.toLocaleString())
      .catch(e => notify(e.message,true));
  };
  snoozeDialog.returnValue = '';
  snoozeDialog.showModal();
}
function groupUnreadIds(group) {
  return group.messages.filter(m => m.matches_filter !== false && m.direction !== 'sent' &&
    (readState.get(m.id) ?? m.unread)).map(m => m.id);
}
function updateGroupReadButton(button, group) {
  const count = groupUnreadIds(group).length;
  button.hidden = !count;
  button.title = 'Mark all as read · ' + count + ' matching ' + (count === 1 ? 'message' : 'messages') +
    (group.kind === 'person' ? ' from this person' : ' in this conversation');
  button.setAttribute('aria-label', button.title);
}

function messageActions(m) {
  const tools = el('span', undefined, 'message-actions');
  const add = (symbol, title, action) => {
    const button = el('button');
    button.type = 'button';
    button.title = title;
    button.setAttribute('aria-label', title);
    const glyph = el('i',undefined,'fa-solid fa-' + symbol + ' fa-fw');
    glyph.setAttribute('aria-hidden','true');
    button.append(glyph);
    button.onclick = async () => {
      button.disabled = true;
      try { await action(); } catch (e) { notify(e.message,true); }
      finally { button.disabled = false; }
    };
    tools.append(button);
    return button;
  };
  if (folder !== 'sent' && folder !== 'archived' && m.direction !== 'sent' && !m.archived) {
    add('thumbtack',m.pinned ? 'Unpin message' : 'Pin message',
      () => changeMail(m.id,'pinned',Number(!m.pinned),m.pinned ? 'Unpinned' : 'Pinned'));
    add('clock',m.snooze_until > Date.now()/1000 ? 'Return to inbox' : 'Snooze message', () => snooze(m));
    if (!m.important) add('box-archive','Archive this message locally',async () => {
      const result = await request('/api/connectors/gmail/messages/archive','POST',{ids:[m.id],archived:true,include_ids:true});
      undoBatch(result.changed_ids,false,true);
      currentGroup = null;
      await reloadList();
    });
  }
  if (m.linked_task) add('list-check','Open linked task', () => location.assign('/user/task/' + m.linked_task.id));
  return tools;
}

function rowSignals(wrap, m, group=null) {
  const task = m.linked_task || group?.messages.find(item => item.linked_task)?.linked_task;
  const tags = el('div',undefined,'row-signals');
  if (m.pinned) tags.append(el('span','Pinned'));
  if (m.snooze_until > Date.now()/1000) tags.append(el('span',new Date(m.snooze_until*1000).toLocaleString()));
  if (m.hint?.reply) tags.append(el('span','Reply?'));
  else if (m.hint?.action) tags.append(el('span','Action'));
  if (m.hint?.deadline) tags.append(el('span','Due ' + m.hint.deadline));
  if (task) tags.append(el('span','Task · ' + task.status.replace('_',' ')));
  if (m.hint?.action) tags.title = m.hint.action;
  if (tags.childElementCount) wrap.querySelector('.message').append(tags);
}
const smartFolder = document.getElementById('smart-folder');
smartFolder.onchange = () => chooseFolder(smartFolder.value || 'inbox');
let wakeTimer;
function scheduleWake(unix) {
  clearTimeout(wakeTimer);
  if (!unix) return;
  const delay = unix*1000 - Date.now() + 500;
  wakeTimer = setTimeout(() => {
    if (delay > 2e9) return scheduleWake(unix);
    notify('Snoozed mail is back in your inbox.');
    reloadList();
    loadDigest();
  }, Math.max(1000,Math.min(delay,2e9)));
}

const helpDialog = document.getElementById('shortcut-dialog');
document.getElementById('shortcuts').onclick = () => helpDialog.showModal();
document.addEventListener('keydown', e => {
  if (e.key !== '?' || e.isComposing || e.ctrlKey || e.altKey || e.metaKey || e.target.isContentEditable ||
      e.target.closest?.('input,textarea,select,dialog') || document.querySelector('dialog[open]')) return;
  e.preventDefault();
  helpDialog.showModal();
});

let userKey, digestDay, digestRun = 0;
const digestDialog = document.getElementById('digest-dialog');
const digestButton = document.getElementById('digest-button');
const digestContent = document.getElementById('digest-content');
const aiDaily = document.getElementById('ai-daily');
function dateAtHome() {
  return new Intl.DateTimeFormat('sv-SE',{timeZone:userSettings.timezone}).format(new Date());
}
async function loadDigest() {
  const run = ++digestRun;
  try {
    const report = await request('/api/inbox/digest','POST',{});
    if (run !== digestRun) return;
    digestDay = report.date;
    digestButton.textContent = 'Today · ' + report.total;
    digestContent.replaceChildren(el('p',report.date + ' · ' + report.replies + ' possible replies · ' + report.due + ' due or overdue'));
    const summary = el('p',undefined,'digest-summary');
    digestContent.append(summary);
    if (!report.total) digestContent.append(el('p','No pending actions detected.'));
    for (const item of report.items) {
      const button = el('button',undefined,'digest-item');
      button.append(el('strong',item.subject || '(No subject)'),el('span',[item.deadline,item.action || 'Review message'].filter(Boolean).join(' · ')));
      button.onclick = () => { digestDialog.close(); currentGroup = null; selectMessage(item.id); };
      digestContent.append(button);
    }
    if (report.total > report.items.length) digestContent.append(el('p','Showing the first 20 suggestions.'));
    if (!aiDaily.checked || !userSettings.ai_enabled || !report.total) return;
    const cacheKey = userKey + ':summary';
    let cached;
    try { cached = JSON.parse(sessionStorage.getItem(cacheKey)); } catch (_) {}
    if (cached?.date === digestDay) { summary.textContent = cached.text; return; }
    summary.textContent = 'Preparing AI summary…';
    const result = await request('/api/inbox/digest','POST',{ai:true});
    if (run !== digestRun) return;
    summary.textContent = result.summary || '';
    sessionStorage.setItem(cacheKey,JSON.stringify({date:report.date,text:summary.textContent}));
  } catch (error) {
    if (run === digestRun) digestContent.append(el('p',error.message,'error'));
  }
}
digestButton.onclick = () => { digestDialog.showModal(); loadDigest(); };
aiDaily.onchange = () => {
  try { localStorage.setItem(userKey + ':ai-daily',String(aiDaily.checked)); } catch (_) {}
  loadDigest();
};

// Keep the last visible row and reading offset private to this tab and signed-in user.
function savePosition() {
  if (!userKey || !lastData) return;
  const state = {folder,view,query:searchText,account:accountFilter,unread:onlyUnread,attachments:onlyAttachments,
    id:selectedId, limit:listLimit, listTop:list.closest('.inbox-panel').scrollTop, readingTop:detail.closest('.review-panel').scrollTop};
  try { sessionStorage.setItem(userKey + ':position',JSON.stringify(state)); } catch (_) {}
}
window.addEventListener('pagehide',savePosition);
function resumePosition() {
  let state;
  try { state = JSON.parse(sessionStorage.getItem(userKey + ':position')); } catch (_) {}
  if (!state || state.account !== accountFilter || !['messages','people','threads'].includes(state.view) ||
      !['inbox','sent','archived',...Array.from(smartFolder.options,o=>o.value)].includes(state.folder)) return;
  view = state.view;
  folder = state.folder;
  onlyAttachments = !!state.attachments;
  onlyUnread = !!state.unread;
  searchBox.value = searchText = state.query || '';
  document.getElementById('filter-attachments').setAttribute('aria-pressed',String(onlyAttachments));
  document.getElementById('filter-unread').setAttribute('aria-pressed',String(onlyUnread));
  folderInbox.setAttribute('aria-pressed',String(folder === 'inbox'));
  folderSent.setAttribute('aria-pressed',String(folder === 'sent'));
  showViewState();
  return async () => {
    const index = groups.length ? groups.findIndex(g => g.messages.some(m => m.id === state.id)) :
      messages.findIndex(m => m.id === state.id);
    if (index >= listLimit || state.limit > listLimit) {
      listLimit = Math.max(state.limit || PAGE, Math.ceil((index + 1) / PAGE) * PAGE);
      renderList(lastData);
    }
    if (state.id && messages.some(m => m.id === state.id)) {
      currentGroup = groups.find(g=>g.messages.some(m=>m.id===state.id)) || null;
      await selectMessage(state.id, true);
      if (selectedId !== state.id) return;
      detail.closest('.review-panel').scrollTop = state.readingTop;
    }
    list.closest('.inbox-panel').scrollTop = state.listTop;
  };
}

async function init() {
  try { await sessionReady; } catch (error) { notify('Could not load session: ' + error.message, true); return; }
  await settingsReady;
  const username = (await sessionReady).user?.username;
  setupSearches(username);
  userKey = 'inboxtend:' + username;
  document.getElementById('daily-opt-in').hidden = !userSettings.ai_enabled;
  try { aiDaily.checked = userSettings.ai_enabled && localStorage.getItem(userKey + ':ai-daily') === 'true'; } catch (_) {}
  loadDigest();
  if (userSettings.websites_enabled) document.getElementById('review-caption').textContent = 'AI guesses may be wrong';
  view = ['people', 'threads', 'messages'].includes(userSettings.inbox_view) ? userSettings.inbox_view : 'people';
  document.getElementById('filter-unread').setAttribute('aria-pressed', String(onlyUnread));
  showViewState();
  const params = new URLSearchParams(location.search);   // From the Dashboard: a day, a sender or a topic
  const wantedQuery = (params.get('q') || '').slice(0, 200);
  if (wantedQuery) {
    folder = params.get('folder') === 'sent' ? 'sent' : 'inbox';
    folderInbox.setAttribute('aria-pressed', String(folder === 'inbox')); folderSent.setAttribute('aria-pressed', String(folder === 'sent'));
    searchBox.value = wantedQuery; searchText = wantedQuery; showViewState();
    if (!params.get('message')) history.replaceState(null, '', location.pathname);
  }
  const wanted = new URLSearchParams(location.search).get('message');   // "Open the email" on a task
  const navigation = performance.getEntriesByType('navigation')[0]?.type;
  const resume = !wanted && !wantedQuery && ['reload','back_forward'].includes(navigation) ? resumePosition() : null;
  if (wanted) history.replaceState(null, '', location.pathname);
  updateFilterCount();
  refreshGmail(false, wanted ? () => { currentGroup = null; selectMessage(wanted); } : resume)
    .catch(error => { gmailStatus.textContent = error.message; if (!lastData) list.textContent = ''; });
  // The server syncs on a timer. While this page is open and visible, look once a minute and redraw only if mail was synced.
  let seen = null, seenImages = null;
  setInterval(async () => {
    if (document.hidden) return;
    if (digestDay !== dateAtHome()) loadDigest();
    try {
      const state = await request('/api/connectors/gmail/status');
      const mark = state.connected ? String(state.last_sync) : null;
      const images = state.image_cache ? state.image_cache.cached + ':' + state.image_cache.total : null;
      if (seen === null) { seen = mark; seenImages = images; return; }
      if (images !== seenImages) {
        seenImages = images;
        if (state.image_cache?.total) {
          gmailSyncProgress.hidden = false;
          gmailSyncProgress.textContent = 'Images ' + state.image_cache.cached.toLocaleString() + '/' + state.image_cache.total.toLocaleString();
        }
      }
      if (mark !== seen && !state.sync.running) { seen = mark; await refreshGmail(); loadDigest(); }
    } catch (error) { /* try again next minute */ }
  }, 60000);
}
init();
