import base64
import json
from email import message_from_bytes
from unittest import TestCase

from connectors.gmail_send import send_reply


class SendReplyTest(TestCase):
    def test_sends_threaded_plain_text_reply(self):
        captured = {}

        class Response:
            def __enter__(self): return self
            def __exit__(self, *args): pass
            def read(self, _limit): return b'{"id":"sent-123"}'

        def opener(request, timeout):
            captured['request'] = request
            captured['timeout'] = timeout
            return Response()

        sent = send_reply('access', 'me@example.com', 'you@example.com', 'Re: Hello',
                          'Thanks\n', 'thread-1', '<original@example.com>', opener=opener)
        self.assertEqual(sent, 'sent-123')
        self.assertEqual(captured['request'].get_header('Authorization'), 'Bearer access')
        payload = json.loads(captured['request'].data)
        self.assertEqual(payload['threadId'], 'thread-1')
        mail = message_from_bytes(base64.urlsafe_b64decode(payload['raw']))
        self.assertEqual(mail['To'], 'you@example.com')
        self.assertEqual(mail['In-Reply-To'], '<original@example.com>')
        self.assertEqual(mail.get_payload(decode=True).decode().strip(), 'Thanks')
