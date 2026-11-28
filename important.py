"""Important mail: mail the user wants to stand out, chosen by sender, by a phrase in the message, or one message at a time.

Local only (nothing changes on the mail server). A rule marks received mail important when the sender address equals it
(kind 'sender') or the subject, preview or body contains the phrase (kind 'phrase', case-insensitive). A message the user
marked or unmarked by hand (`important_manual`) ignores the rules. Important mail is never filed under Archived.
"""
from __future__ import annotations

import time

KINDS = ('sender', 'phrase')
DEFAULT_PHRASES = ('added to your earnings',)   # Referral income notices: "$10 added to your earnings! Thanks for referring."
_RECEIVED = "label_ids NOT LIKE '%\"SENT\"%'"


def _like(value):
    return '%' + value.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_') + '%'


def _clean(kind, value):
    value = ' '.join((value or '').split()).lower()
    if kind == 'sender':
        if not (3 <= len(value) <= 254 and '@' in value and ' ' not in value):
            raise ValueError('Enter a full email address')
    elif kind == 'phrase':
        if not 3 <= len(value) <= 120:
            raise ValueError('The phrase must be 3 to 120 characters')
    else:
        raise ValueError('Unknown rule type')
    return value


def ensure_defaults(db, user_id):
    """Give each user the starter phrase rules once; a rule they delete later stays deleted."""
    db.execute('CREATE TABLE IF NOT EXISTS important_seeded (user_id INTEGER PRIMARY KEY)')
    if db.execute('SELECT 1 FROM important_seeded WHERE user_id=?', (user_id,)).fetchone():
        return
    with db:
        for phrase in DEFAULT_PHRASES:
            db.execute('INSERT OR IGNORE INTO important_rules(user_id,kind,value,created_at) VALUES (?,?,?,?)', (user_id, 'phrase', phrase, int(time.time())))
        db.execute('INSERT OR IGNORE INTO important_seeded(user_id) VALUES (?)', (user_id,))
    apply(db, user_id)   # Mail already stored is marked right away, not at the next sync.


def rules(db, user_id):
    ensure_defaults(db, user_id)
    return [{'id': r['id'], 'kind': r['kind'], 'value': r['value'], 'added': r['created_at']}
            for r in db.execute('SELECT * FROM important_rules WHERE user_id=? ORDER BY created_at DESC,id DESC', (user_id,))]


def apply(db, user_id):
    """Mark received mail that matches a rule important, and take important mail out of Archived. Returns how many were newly marked."""
    ensure_defaults(db, user_id)
    parts, params = [], []
    for r in db.execute('SELECT kind,value FROM important_rules WHERE user_id=?', (user_id,)):
        if r['kind'] == 'sender':
            parts.append('peer_email=?'); params.append(r['value'])
        else:
            parts.append("(subject LIKE ? ESCAPE '\\' OR snippet LIKE ? ESCAPE '\\' OR body_text LIKE ? ESCAPE '\\')"); params += [_like(r['value'])] * 3
    marked = 0
    with db:
        if parts:
            marked = db.execute(f"UPDATE gmail_messages SET important=1 WHERE user_id=? AND important=0 AND important_manual IS NULL AND {_RECEIVED} AND ({' OR '.join(parts)})",
                                (user_id, *params)).rowcount
        db.execute('UPDATE gmail_messages SET archived=0 WHERE user_id=? AND important=1 AND archived=1', (user_id,))
    return marked


def recompute(db, user_id):
    """After a rule was removed: forget what the rules decided and decide again (hand-marked messages keep their mark)."""
    with db:
        db.execute('UPDATE gmail_messages SET important=0 WHERE user_id=? AND important=1 AND important_manual IS NULL', (user_id,))
    return apply(db, user_id)


def add_rule(db, user_id, kind, value):
    value = _clean(kind, value)
    ensure_defaults(db, user_id)
    with db:
        db.execute('INSERT OR IGNORE INTO important_rules(user_id,kind,value,created_at) VALUES (?,?,?,?)', (user_id, kind, value, int(time.time())))
    return {'kind': kind, 'value': value, 'marked': apply(db, user_id)}


def add_sender_rule(db, user_id, message_id):
    """Always important: the sender of this received message. None if the message is unknown; ValueError if it has no sender."""
    row = db.execute('SELECT label_ids,peer_email FROM gmail_messages WHERE user_id=? AND message_id=?', (user_id, message_id)).fetchone()
    if row is None:
        return None
    if '"SENT"' in (row['label_ids'] or '') or not row['peer_email']:
        raise ValueError('Only mail you received has a sender that can be marked important')
    return add_rule(db, user_id, 'sender', row['peer_email'])


def remove_rule(db, user_id, rule_id):
    with db:
        if not db.execute('DELETE FROM important_rules WHERE user_id=? AND id=?', (user_id, rule_id)).rowcount:
            return None
    return {'removed': True, 'unmarked': recompute_count(db, user_id)}


def recompute_count(db, user_id):
    before = db.execute('SELECT COUNT(*) FROM gmail_messages WHERE user_id=? AND important=1', (user_id,)).fetchone()[0]
    recompute(db, user_id)
    return before - db.execute('SELECT COUNT(*) FROM gmail_messages WHERE user_id=? AND important=1', (user_id,)).fetchone()[0]


def set_message(db, user_id, message_id, important):
    """Mark or unmark one message by hand; this overrides the rules for it. None if the message is unknown."""
    with db:
        done = db.execute('UPDATE gmail_messages SET important_manual=?,important=?,archived=CASE WHEN ?=1 THEN 0 ELSE archived END WHERE user_id=? AND message_id=?',
                          (1 if important else 0, 1 if important else 0, 1 if important else 0, user_id, message_id)).rowcount
    return {'important': bool(important)} if done else None
