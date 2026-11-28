'use strict';
// The Important page: the rules (senders and phrases) and the mail they mark.
const rulesBox = document.getElementById('rules');
const mailListBox = document.getElementById('important-mail');
const SHOWN = 100;
let importantMessages = [], visible = SHOWN;

function ruleRow(rule) {
  const row = el('div', undefined, 'message');
  Object.assign(row.style, {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem'});
  const text = el('div', undefined, 'min-w-0');
  text.append(el('div', rule.value), el('div', rule.kind === 'sender' ? 'Sender: every message from this address' : 'Phrase: in the subject, preview or text', 'meta'));
  const remove = iconButton('xmark', 'Remove');
  remove.addEventListener('click', async () => {
    if (!confirm('Remove this rule? Mail it marked important is unmarked (messages you marked by hand stay).')) return;
    remove.disabled = true;
    try {
      const result = await request('/api/important/rules/remove', 'POST', {id: rule.id});
      notify(result.unmarked + ' message(s) are no longer important.');
      await load();
    } catch (error) { notify(error.message, true); remove.disabled = false; }
  });
  row.append(text, remove);
  return row;
}

function mailRow(m) {
  const item = el('a', undefined, 'message important' + (m.unread ? ' unread' : ''));
  item.href = '/user/mail/' + encodeURIComponent(m.id);
  const who = el('div', m.from || 'Unknown sender');
  const star = icon('star'); star.classList.add('star-important'); who.prepend(star, document.createTextNode(' '));
  item.append(who, el('div', m.subject || '(No subject)'), el('div', formatWhen(m.internal_date, m.date || 'No date') + (m.snippet ? ' — ' + m.snippet : ''), 'meta'));
  return item;
}

function renderMail() {
  mailListBox.replaceChildren();
  document.getElementById('mail-caption').textContent = importantMessages.length ? importantMessages.length + ' message(s)' : '';
  if (!importantMessages.length) { mailListBox.textContent = 'No important mail yet.'; return; }
  const list = el('div', undefined, 'grid gap-2');
  for (const m of importantMessages.slice(0, visible)) list.append(mailRow(m));
  mailListBox.append(list);
  if (importantMessages.length > visible) {
    const more = iconButton('plus', 'Show more (' + (importantMessages.length - visible) + ' left)');
    more.className += ' mt-3';
    more.addEventListener('click', () => { visible += SHOWN; renderMail(); });
    mailListBox.append(more);
  }
}

async function load() {
  const [rules, listing] = await Promise.all([
    request('/api/important/rules'),
    request('/api/connectors/gmail/messages?folder=inbox&view=messages&q=' + encodeURIComponent('is:important')).catch(error => ({messages: [], error: error.message}))]);
  rulesBox.replaceChildren();
  document.getElementById('rules-caption').textContent = rules.rules.length ? rules.rules.length + ' rule(s)' : '';
  if (!rules.rules.length) rulesBox.textContent = 'No rules yet. Add a phrase or an address above, or mark a message from its page.';
  else { const list = el('div', undefined, 'grid gap-2'); for (const r of rules.rules) list.append(ruleRow(r)); rulesBox.append(list); }
  importantMessages = listing.messages || [];
  renderMail();
  if (listing.error) mailListBox.append(el('p', listing.error, 'error'));
}

document.getElementById('rule-form').addEventListener('submit', async event => {
  event.preventDefault();
  const input = document.getElementById('rule-value'), value = input.value.trim();
  if (!value) return;
  const kind = /^\S+@\S+$/.test(value) ? 'sender' : 'phrase';
  try {
    const result = await request('/api/important/rules', 'POST', {kind, value});
    notify('Rule added: ' + result.marked + ' message(s) marked important.');
    input.value = '';
    await load();
  } catch (error) { notify(error.message, true); }
});

(async () => {
  try { await sessionReady; await settingsReady; await load(); }
  catch (error) { notify(error.message, true); rulesBox.textContent = ''; mailListBox.textContent = ''; }
})();
