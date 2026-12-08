"""Send an explicitly confirmed plain-text Gmail reply."""
import base64
import json
import re
from email.message import EmailMessage
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

API = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send'

class GmailSendError(RuntimeError):
    pass

def send_reply(token, sender, recipient, subject, body, thread_id, original_id='', references='', *, opener=urlopen):
    mail = EmailMessage()
    mail['From'] = sender
    mail['To'] = recipient
    mail['Subject'] = subject
    if original_id and re.fullmatch(r'<[^<>\r\n\s]+@[^<>\r\n\s]+>', original_id):
        mail['In-Reply-To'] = original_id
        prior = re.findall(r'<[^<>\r\n\s]+@[^<>\r\n\s]+>', references)[:20]
        mail['References'] = ' '.join([*prior, original_id])
    mail.set_content(body)
    payload = {'raw': base64.urlsafe_b64encode(mail.as_bytes()).decode('ascii')}
    if thread_id: payload['threadId'] = thread_id
    req = Request(API, data=json.dumps(payload).encode(), method='POST', headers={
        'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json', 'Accept': 'application/json'})
    try:
        with opener(req, timeout=30) as response:
            result = json.loads(response.read(100_001))
    except HTTPError as exc:
        if exc.code in (401, 403): raise GmailSendError('Gmail refused sending. Reconnect this account with write access in Settings.') from None
        raise GmailSendError(f'Gmail rejected the message (HTTP {exc.code}). Check Sent mail before retrying.') from None
    except (URLError, TimeoutError, OSError):
        raise GmailSendError('The send result is unknown. Check Gmail Sent mail before retrying.') from None
    if not isinstance(result, dict) or not result.get('id'):
        raise GmailSendError('Gmail did not confirm sending. Check Sent mail before retrying.')
    return result['id']
