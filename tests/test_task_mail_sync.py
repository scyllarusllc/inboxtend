import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import gmail_web
from tasks import connection, create_task, scope_source


class TaskMailSyncTests(unittest.TestCase):
    def test_conversation_sync_fetches_only_thread_message_ids(self):
        with tempfile.TemporaryDirectory() as directory:
            path = str(Path(directory) / 'data.sqlite3')
            with connection(path) as db:
                db.execute("INSERT INTO gmail_connections(id,user_id,email,prefix,connected_at,scopes,refresh_token) "
                           "VALUES(1,1,'me@example.org','',0,'readonly',X'00')")
                db.execute("INSERT INTO gmail_messages(user_id,message_id,thread_id,peer_email,account_id,fetched_at) "
                           "VALUES(1,'m1','thread-1','sender@example.org',1,0)")
                db.commit()
                task = create_task(db,scope_source(db,1,'m1','threads'),
                                   {'title':'Check reply','description':'','priority':'medium'},1)
            gmail_web._TASK_PROGRESS[(1,task['id'])] = {'running':True,'total':0,'done':0,'failed':0,'error':None}
            items = []
            def fake_fetch(_token, mid, _limit):
                items.append(mid)
                return {'id':mid,'thread_id':'thread-1','headers':{},'label_ids':['INBOX'],'attachments':[]}
            with patch.object(gmail_web,'_access_token',return_value='token'), \
                 patch.object(gmail_web,'get_thread_message_ids',return_value=['m1','m2']) as thread_ids, \
                 patch.object(gmail_web,'_fetch',side_effect=fake_fetch), \
                 patch.object(gmail_web,'_store'):
                gmail_web._task_sync_background(path,{},1,task['id'])
            self.assertEqual(items,['m1','m2'])
            thread_ids.assert_called_once_with('token','thread-1')
            self.assertEqual(gmail_web.task_sync_progress(1,task['id'])['done'],2)


if __name__ == '__main__': unittest.main()
