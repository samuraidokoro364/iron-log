"""Exercise the production sync UI with a synthetic Drive API. No outbound requests."""
import json
import threading
from urllib.parse import urlparse, parse_qs
from http.server import ThreadingHTTPServer
from uuid import uuid4
import shutil
from playwright.sync_api import sync_playwright, expect
from journal_browser import AppFiles, backup, legacy, restore, tab


class DummyDrive:
    def __init__(self):
        self.files = {}
        self.media = {}
        self.writes = []
        self.fail_next_upload = False

    def route(self, route):
        req = route.request
        url = urlparse(req.url)
        path = url.path
        def reply(data, status=200):
            route.fulfill(status=status, json=data)
        if not req.headers.get('authorization','').startswith('Bearer dummy-'):
            reply({},401)
            return
        owner = req.headers['authorization'].removeprefix('Bearer dummy-')
        if path.endswith('/about'):
            reply({'user':{'permissionId':owner}})
        elif path.endswith('/generateIds'):
            reply({'ids':[uuid4().hex for _ in range(int(parse_qs(url.query)['count'][0]))]})
        elif req.method == 'POST':
            if 'multipart' in req.headers.get('content-type',''):
                lines = req.post_data.splitlines()
                meta = json.loads(next(line for line in lines if line.startswith('{')))
                content = next(line for line in lines if line.startswith('id,dateJst'))
            else:
                meta = req.post_data_json
                content = ''
            fid = meta['id']
            assert fid not in self.files
            self.files[fid] = dict(meta, ownedByMe=True,trashed=False,version='1',
                                   permissions=[{'role':'owner','id':owner,'type':'user'}])
            self.media[fid] = content
            reply({'id':fid})
        else:
            fid = path.split('/')[-1]
            if fid not in self.files:
                reply({},404)
            elif req.method == 'PATCH':
                if self.fail_next_upload:
                    self.fail_next_upload = False
                    reply({},503)
                    return
                self.writes.append(fid)
                self.replace(fid,req.post_data)
                reply({'id':fid})
            elif parse_qs(url.query).get('alt') == ['media']:
                route.fulfill(body=self.media[fid],content_type='text/csv')
            else:
                reply(self.files[fid])

    def replace(self, fid, text):
        self.media[fid] = text
        self.files[fid]['version'] = str(int(self.files[fid]['version'])+1)


def run():
    server = ThreadingHTTPServer(('127.0.0.1',0),AppFiles)
    threading.Thread(target=server.serve_forever,daemon=True).start()
    origin = 'http://127.0.0.1:'+str(server.server_port)
    google = DummyDrive()
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=shutil.which('chromium'))
            def device():
                ctx = browser.new_context(service_workers='block')
                ctx.route('**/*',lambda r: r.continue_() if r.request.url.startswith(origin) else r.abort())
                ctx.route('https://www.googleapis.com/**',google.route)
                ctx.route('https://accounts.google.com/gsi/client', lambda r:r.fulfill(content_type='text/javascript',
                    body="""window.google={accounts:{oauth2:{initTokenClient(o){
                      if(o.scope!=='https://www.googleapis.com/auth/drive.file') throw Error('scope');
                      return {requestAccessToken(){o.callback({access_token:'dummy-'+(window.testOwner||'A'),expires_in:3600});}};
                    }}}}"""))
                p = ctx.new_page()
                p.clock.install()
                p.goto(origin+'/iron-log/')
                restore(p,legacy)
                tab(p,'設定・同期')
                p.get_by_label('ウェブ用OAuthクライアントID').fill('dummy.apps.googleusercontent.com')
                p.get_by_role('button',name='Google接続を準備').click()
                p.get_by_role('button',name='Google Drive に接続').click()
                panel = p.locator('section').filter(has=p.get_by_role('heading',name='この端末の同期',exact=True))
                expect(panel.get_by_role('button',name='今すぐ更新')).to_be_enabled()
                config = p.evaluate("JSON.parse(localStorage.getItem('iron-log.device-drive.v1'))")
                return p,panel,config

            p,panel,c = device()
            _,_,other = device()
            assert c['id']!=other['id'] and c['owner']==other['owner']
            for key in ['folder','csv','archive','report','probe']:
                assert c[key]!=other[key]
            assert c['archive'] not in google.media and c['report'] not in google.media
            assert c['probe'] in google.media and c['csv'] in google.media
            csv = 'id,dateJst,source,method,minutes\r\nx,2026-01-02,Muse,usage_gap,410'
            google.replace(c['csv'],csv)
            panel.get_by_label('AIの食事推定を meals.json から読み込む').check()
            panel.get_by_label('全記録を非公開バックアップ').check()
            panel.get_by_label('Museの睡眠CSVを定期的に読み込む').check()
            panel.get_by_role('checkbox',name='体組成',exact=True).check()
            panel.get_by_role('checkbox',name='睡眠',exact=True).check()
            panel.get_by_role('button',name='同期設定を適用').click()
            expect(panel.get_by_text('同期設定を保存しました。')).to_be_visible()
            full = json.loads(google.media[c['archive']])
            assert full['workouts'][0]['note']=='DUMMY_PRIVATE_NOTE' and full['bodyMetrics']==legacy['bodyMetrics']
            out = json.loads(google.media[c['report']])
            assert set(out)=={'schema','version','timeZone','days','sleep','bodyMetrics'}
            assert out['bodyMetrics'][0]['weightKg']==70 and out['days'][0]['bodyMetrics']['ids']==['body-demo']
            assert out['sleep'][0]['minutes']==410
            assert 'DUMMY_PRIVATE_NOTE' not in google.media[c['report']]
            assert 'clientId' not in google.media[c['archive']]
            def wait_version(key, file_id):
                p.wait_for_function("([key,v]) => JSON.parse(localStorage.getItem('iron-log.device-drive.v1'))[key] === v",
                                    arg=[key,google.files[file_id]['version']])
            # Leave the sleep tab open. Only the production polling timer observes these changes.
            tab(p,'睡眠')
            feed = csv + '\r\ny,2026-01-03,Muse,usage_gap,390'
            google.replace(c['csv'],feed)
            p.clock.fast_forward(61000)
            expect(p.locator('article b')).to_have_text(['390 分','410 分'])
            wait_version('sleepVersion',c['csv'])
            expect(p.get_by_text('前回読み込んだCSV　2件')).to_be_visible()
            google.replace(c['csv'],feed.replace('390','395'))
            p.clock.fast_forward(61000)
            expect(p.locator('article b')).to_have_text(['395 分','410 分'])
            wait_version('sleepVersion',c['csv'])
            google.replace(c['csv'],feed + '\r\nbroken,row')
            p.clock.fast_forward(61000)
            expect(p.get_by_role('alert')).to_contain_text('4行目')
            expect(p.locator('article b')).to_have_text(['395 分','410 分'])
            # Keep both nights. A corrected CSV and an agent photo estimate arrive automatically.
            csv = feed.replace('390','395')
            google.replace(c['csv'],csv)
            cfg = p.evaluate("JSON.parse(localStorage.getItem('iron-log.device-drive.v1'))")
            meal = {'id':'photo-test','dateJst':'2026-01-02','source':'Dummy AI','origin':'photo',
                    'items':[{'id':'a','name':'ダミー料理','nutrients':[]}]}
            payload = {'schema':'iron-log.analysis','version':1,'timeZone':'Asia/Tokyo','meals':[meal]}
            tab(p,'食事')
            p.get_by_label('食べた日（JST）').fill('2026-01-02')
            google.replace(cfg['mealFile'],json.dumps(payload))
            p.clock.fast_forward(61000)
            expect(p.locator('article').filter(has_text='ダミー料理')).to_contain_text('1食目')
            expect(p.locator('article').filter(has_text='ダミー料理')).to_contain_text('要確認')
            wait_version('mealVersion',cfg['mealFile'])
            meal['items'][0]['name'] = '訂正されたダミー料理'
            google.replace(cfg['mealFile'],json.dumps(payload))
            p.clock.fast_forward(61000)
            expect(p.locator('article').filter(has_text='訂正されたダミー料理')).to_contain_text('1食目')
            wait_version('mealVersion',cfg['mealFile'])
            tab(p,'設定・同期')
            # A later Muse edit is observed on focus; retry an interrupted backup.
            google.replace(c['csv'],csv.replace('410','450'))
            google.fail_next_upload=True
            p.evaluate("window.dispatchEvent(new Event('focus'))")
            expect(panel).to_contain_text('HTTP 503')
            panel.get_by_role('button',name='今すぐ更新').click()
            expect(panel.get_by_text('同期しました。',exact=True)).to_be_visible()
            nights = json.loads(google.media[c['archive']])['sleep']
            assert len(nights)==2 and nights[0]['minutes']==450
            count = len(google.writes)
            panel.get_by_role('button',name='今すぐ更新').click()
            expect(panel.get_by_role('button',name='今すぐ更新')).to_be_enabled()
            assert len(google.writes)==count and not {other['archive'],other['report']}.intersection(google.media)
            panel.get_by_role('checkbox',name='体組成',exact=True).uncheck()
            panel.get_by_role('button',name='同期設定を適用').click()
            expect(panel.get_by_text('同期設定を保存しました。')).to_be_visible()
            assert 'bodyMetrics' not in json.loads(google.media[c['report']])
            # Public ACL must stop reads/uploads before health data is transferred.
            google.files[c['folder']]['permissions'].append({'role':'reader','type':'anyone','id':'anyone'})
            count = len(google.writes)
            panel.get_by_role('button',name='今すぐ更新').click()
            expect(panel.get_by_role('alert')).to_contain_text('非公開設定')
            assert count==len(google.writes)
            p.reload()
            tab(p,'設定・同期')
            expect(p.get_by_role('button',name='Google接続を準備')).to_be_visible()
            p.evaluate("window.testOwner='B'")
            p.get_by_role('button',name='Google接続を準備').click()
            p.get_by_role('button',name='Google Drive に接続').click()
            expect(panel.get_by_role('alert')).to_contain_text('別のアカウント')
            assert count==len(google.writes)
            # The direct CSV source uses a real persistent file handle in a separate test profile.
            ctx = browser.new_context(service_workers='block')
            ctx.route('**/*',lambda r: r.continue_() if r.request.url.startswith(origin) else r.abort())
            f = ctx.new_page()
            f.goto(origin+'/iron-log/')
            tab(f,'睡眠')
            f.evaluate("""async csv => {
                const handle = await (await navigator.storage.getDirectory()).getFileHandle('muse.csv',{create:true});
                const writer = await handle.createWritable(); await writer.write(csv); await writer.close();
                window.showOpenFilePicker = async () => [handle];
            }""",csv)
            f.get_by_text('更新されるCSVを参照',exact=True).click()
            f.get_by_role('button',name='参照するCSVを選ぶ').click()
            expect(f.get_by_text('参照中　muse.csv')).to_be_visible()
            f.get_by_text('日付で絞り込む',exact=True).click()
            f.get_by_label('起床日（JST）').fill('2026-01-02')
            expect(f.locator('article b')).to_contain_text('410')
            f.reload()
            f.evaluate("""async csv => {
                const handle = await (await navigator.storage.getDirectory()).getFileHandle('muse.csv');
                const writer = await handle.createWritable(); await writer.write(csv); await writer.close();
                window.dispatchEvent(new Event('focus'));
            }""",csv.replace('410','450'))
            tab(f,'睡眠')
            f.get_by_text('日付で絞り込む',exact=True).click()
            f.get_by_label('起床日（JST）').fill('2026-01-02')
            expect(f.locator('article b')).to_contain_text('450')
            assert len(backup(f)['sleep'])==2
            browser.close()
            print('PASS: separate device folders, opt-in backup and AI fields, updated sleep CSV, retry, private ACL enforcement, account mismatch.')
    finally:
        server.shutdown()
        server.server_close()

if __name__=='__main__':
    run()
