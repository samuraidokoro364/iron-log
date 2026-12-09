"""Production UI check with isolated Chromium, IndexedDB, and synthetic records only."""
import json
import os
import shutil
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse
import mimetypes
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / 'dist'
legacy_dist = os.getenv('IRON_LOG_V1_DIST')
build = Path(legacy_dist) if legacy_dist else DIST
day = '2026-01-02'
legacy = {
    'bodyMetrics': [{'id':'body-demo','weight':70,'bodyFatPct':18,'recordedAt':day+' 10:00'}],
    'workouts': [{'id':'set-demo','bodyPart':'胸','exercise':'ダミープレス','weightKg':12,'reps':8,
                  'recordedAt':day+' 00:01','setOrder':0,'note':'DUMMY_PRIVATE_NOTE'}],
    'exercises': [{'bodyPart':'胸','exercises':['ダミープレス']}],
}

class AppFiles(BaseHTTPRequestHandler):
    def do_GET(self):
        path = urlparse(self.path).path
        if path == '/blank':
            self.send_response(200)
            self.send_header('Content-Type','text/html')
            self.end_headers()
            self.wfile.write(b'<html></html>')
            return
        if not path.startswith('/iron-log/'):
            self.send_error(404)
            return
        f = (build / (path.removeprefix('/iron-log/') or 'index.html')).resolve()
        if not f.is_relative_to(build.resolve()) or not f.is_file():
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header('Cache-Control','no-store')
        self.send_header('Content-Type',mimetypes.guess_type(f.name)[0] or 'application/octet-stream')
        self.end_headers()
        self.wfile.write(f.read_bytes())
    def log_message(self, *_):
        pass

def attachment(name, contents):
    return {'name':name,'mimeType':'text/csv' if name.endswith('.csv') else 'application/json',
            'buffer':(contents if isinstance(contents,str) else json.dumps(contents)).encode()}

def downloaded(page, name):
    with page.expect_download() as event:
        page.get_by_role('button',name=name,exact=True).click()
    return Path(event.value.path()).read_text(encoding='utf-8-sig')

def backup(page):
    page.get_by_role('button',name='設定・同期',exact=True).click()
    return json.loads(downloaded(page,'バックアップ(エクスポート)を保存する'))

def restore(page, data):
    page.get_by_role('button',name='設定・同期',exact=True).click()
    page.locator('input[type=file]').set_input_files(attachment('dummy-backup.json',data))
    expect(page.get_by_role('heading',name='筋トレを記録')).to_be_visible()

def tab(page, name):
    page.locator('.tab-bar').get_by_role('button',name=name,exact=True).click()

def meals(page):
    tab(page,'食事')
    page.get_by_label('食べた日（JST）',exact=True).fill(day)

def import_file(page, name, data):
    is_sleep = name.endswith('.csv')
    tab(page,'睡眠' if is_sleep else '食事')
    importer = page.locator('details').filter(has=page.get_by_text('ファイルから取り込む',exact=True)).first
    if importer.get_attribute('open') is None:
        page.get_by_text('ファイルから取り込む',exact=True).click()
    page.get_by_label('睡眠のJSON・CSV' if is_sleep else '食事のJSON').set_input_files(attachment(name,data))
    confirm = page.get_by_role('button',name='取り込みを確定')
    confirm.click()
    expect(confirm).to_have_count(0)

def run():
    global build
    server = ThreadingHTTPServer(('127.0.0.1',0),AppFiles)
    threading.Thread(target=server.serve_forever,daemon=True).start()
    origin = 'http://127.0.0.1:'+str(server.server_port)
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=os.getenv('CHROME_PATH') or shutil.which('chromium'))
            def context():
                ctx = browser.new_context(service_workers='block',timezone_id='America/Los_Angeles',
                                          viewport={'width':390,'height':844})
                ctx.route('**/*',lambda route: route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
                return ctx
            ctx = context()
            page = ctx.new_page()
            page.set_default_timeout(6000)
            errors = []
            page.on('pageerror',lambda e: errors.append(str(e)))
            if legacy_dist:
                page.goto(origin+'/iron-log/')
                restore(page,legacy)
                before = backup(page)
                assert before == legacy
            else:
                page.goto(origin+'/blank')
                page.evaluate("""data => new Promise((resolve,reject) => {
                  const r = indexedDB.open('iron-log',1);
                  r.onupgradeneeded = () => {
                    for (const k of ['bodyMetrics','workouts','exercises']) {
                      const s = r.result.createObjectStore(k,{keyPath:k === 'exercises' ? 'bodyPart':'id'});
                      if (k !== 'exercises') s.createIndex('by-date','recordedAt');
                      data[k].forEach(v=>s.put(v));
                    }
                  };
                  r.onsuccess=()=>{ r.result.close();resolve(); }; r.onerror=()=>reject(r.error);
                })""",legacy)
            build = DIST
            page.goto(origin+'/iron-log/')
            post = backup(page)
            assert all(post[k] == v for k,v in legacy.items())
            assert page.locator('.tab-bar button').all_inner_texts() == ['体組成','筋トレ','食事','睡眠','設定・同期']
            tab(page,'設定・同期')
            assert page.get_by_role('button',name='選択項目をJSONで保存').is_disabled()
            # No request may carry journal data or the chosen photo.
            requests = []
            page.on('request',lambda r: requests.append((r.method,r.url)))
            tab(page,'睡眠')
            assert page.get_by_role('button',name='＋ 食事を記録').count()==0
            samples = page.get_by_text('入力形式・ダミー例',exact=True)
            page.get_by_text('ファイルから取り込む',exact=True).click()
            samples.click()
            sleep_csv = downloaded(page,'睡眠CSV例を保存')
            tab(page,'食事')
            assert page.get_by_label('睡眠のJSON・CSV').count()==0
            page.get_by_text('ファイルから取り込む',exact=True).click()
            page.get_by_text('入力形式・ダミー例',exact=True).click()
            estimate = json.loads(downloaded(page,'食事JSON例を保存'))
            for _ in range(2):
                import_file(page,'sleep.csv',sleep_csv)
                import_file(page,'meal.json',estimate)
            tab(page,'設定・同期')
            page.get_by_role('checkbox',name='食事',exact=True).check()
            pending = json.loads(downloaded(page,'選択項目をJSONで保存'))
            assert pending['meals'] == [] and 'sleep' not in pending and 'sets' not in pending
            meals(page)
            page.get_by_role('button',name='編集・確認').click()
            page.get_by_label('料理／食材名').fill('訂正したダミー料理')
            page.get_by_label('食べた量',exact=True).fill('90')
            page.get_by_role('button',name='デフォルト食品に保存').click()
            page.get_by_role('button',name='内容を確認して保存').click()
            import_file(page,'meal.json',estimate)
            expect(page.get_by_text('訂正したダミー料理 90g')).to_be_visible()
            tab(page,'設定・同期')
            for label in ['睡眠','筋トレ','食事']:
                page.get_by_role('checkbox',name=label).check()
            payload = json.loads(downloaded(page,'選択項目をJSONで保存'))
            assert len(payload['days']) == 1
            d = payload['days'][0]
            assert d['dateJst'] == day
            assert [d[k]['ids'] for k in ('sleep','meals','sets')] == [['s-demo'],['meal-demo'],['set-demo']]
            assert payload['sets'][0]['timeStatus'] == 'assumed_jst'
            assert 'DUMMY_PRIVATE_NOTE' not in json.dumps(payload) and 'bodyMetrics' not in payload
            assert 'importHash' not in json.dumps(payload) and 'foods' not in payload
            assert 'minutes' in downloaded(page,'睡眠CSV') and 'setOrder' in downloaded(page,'筋トレCSV')
            assert 'nutrientSource' in downloaded(page,'食事CSV') and 'knownItems' in downloaded(page,'栄養合計CSV')
            meals(page)
            expect(page.get_by_role('heading',name='2食目を追加')).to_be_visible()
            page.get_by_role('button',name='いつもの食品から').click()
            page.get_by_role('button',name='訂正したダミー料理 90g').click()
            expect(page.get_by_label('料理／食材名')).to_have_value('訂正したダミー料理')
            page.get_by_label('食べた量',exact=True).fill('45')
            page.get_by_role('button',name='＋ 料理／食材').click()
            page.get_by_label('料理／食材名').nth(1).fill('量が不明の一品')
            second = page.locator('fieldset').nth(1)
            second.get_by_text('栄養値・出典を確認／修正').click()
            second.get_by_role('button',name='＋ ビタミン・ミネラル').click()
            second.get_by_label('栄養素名',exact=True).fill('ビタミンC')
            micro = second.locator('details').last
            micro.get_by_label('値（mg）',exact=True).fill('30')
            micro.get_by_label('栄養素の出典').fill('ダミーの栄養成分表示')
            micro.get_by_label('値の区分').select_option('reported')
            page.get_by_role('button',name='内容を確認して保存').click()
            expect(page.get_by_text('一部のみ（2/3品）',exact=True)).to_be_visible()
            daily = page.get_by_role('heading',name='日別栄養合計（確認済みの食事）').locator('+ dl')
            expect(daily).to_contain_text('225 kcal')
            expect(daily).to_contain_text('ビタミンC')
            expect(daily).to_contain_text('30 mg')
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            assert all(url.startswith(('blob:', 'data:')) for _,url in requests), requests
            full = backup(page)
            assert (len(full['sleep']),len(full['meals']),len(full['foods'])) == (1,2,1)
            assert sorted(m['mealNumber'] for m in full['meals']) == [1,2]
            assert 'dummy-image.png' not in json.dumps(full)
            restore(page,legacy)
            assert backup(page) == full
            # Restore in a fresh database, not just over matching rows.
            ctx2 = context()
            p2 = ctx2.new_page()
            p2.goto(origin+'/iron-log/')
            restore(p2,full)
            assert backup(p2) == full
            restore(p2,full)
            assert backup(p2) == full
            # A bad new record after valid old records must roll the whole backup back.
            broken = {**full,'bodyMetrics':[{**full['bodyMetrics'][0],'weight':999}], 'foods':[{'id':'broken'}]}
            dialogs = []
            p2.on('dialog',lambda d: (dialogs.append(d.message),d.accept()))
            with p2.expect_event('dialog'):
                p2.locator('input[type=file]').set_input_files(attachment('broken.json',broken))
            assert dialogs and backup(p2) == full
            # The normal new-workout form records JST even in a non-Japanese device zone.
            p2.get_by_role('button',name='筋トレ',exact=True).click()
            field = p2.locator('input[type=datetime-local]')
            assert field.input_value() == p2.evaluate("new Date(Date.now()+9*3600000).toISOString().slice(0,16)")
            field.fill('2026-01-02T00:03')
            p2.get_by_placeholder('60',exact=True).fill('25')
            p2.get_by_placeholder('回数',exact=True).fill('10')
            p2.get_by_role('button',name='＋セット').click()
            p2.get_by_role('button',name='n',exact=True).click()
            p2.get_by_role('button',name='記録する（2セット）').click()
            expect(p2.get_by_role('button',name='記録する（0セット）')).to_be_visible()
            tab(p2,'設定・同期')
            p2.get_by_role('checkbox',name='筋トレ').check()
            sets = json.loads(downloaded(p2,'選択項目をJSONで保存'))['sets'][-2:]
            assert [(v['setOrder'],v['reps']) for v in sets] == [(0,10),(1,None)]
            assert all(v['dateJst']==day and v['timeStatus']=='recorded' for v in sets)
            changed = json.loads(json.dumps(estimate))
            changed['meals'][0]['items'][0]['nutrients'][0]['value'] = 175
            import_file(p2,'corrected-meal.json',changed)
            import_file(p2,'corrected-meal.json',changed)
            corrected_sleep = sleep_csv.replace(',450,420,480,', ',440,420,480,')
            import_file(p2,'corrected-sleep.csv',corrected_sleep)
            changed_backup = backup(p2)
            changed_meal = next(m for m in changed_backup['meals'] if m['id']=='meal-demo')
            assert changed_meal['review']=='pending' and len(changed_backup['meals'])==2
            assert changed_meal['items'][0]['nutrients'][0]['value']==175
            assert len(changed_backup['sleep'])==1 and changed_backup['sleep'][0]['minutes']==440
            # Templates can be created without logging a meal. Photo estimates need no numeric entry.
            meals(p2)
            p2.get_by_role('button',name='いつもの食品から').click()
            p2.get_by_role('button',name='＋ 定番食品を登録').click()
            p2.get_by_label('料理／食材名').fill('テスト用定番')
            p2.get_by_role('button',name='デフォルト食品に保存').click()
            expect(p2.get_by_role('button',name='テスト用定番')).to_be_visible()
            p2.get_by_role('button',name='写真で記録').click()
            p2.get_by_text('指示を表示',exact=True).click()
            prompt = p2.get_by_label('AIへの指示',exact=True).input_value()
            photo = json.loads(prompt.split('\n')[-1])
            photo['meals'][0]['items'][0]['name'] = '写真のダミー料理'
            p2.get_by_label('AIが返したJSONを貼り付け').fill(json.dumps(photo))
            p2.get_by_role('button',name='推定結果を確認').click()
            expect(p2.get_by_label('料理／食材名')).to_have_value('写真のダミー料理')
            p2.get_by_role('button',name='内容を確認して保存').click()
            third = p2.locator('article').filter(has_text='写真のダミー料理')
            expect(third).to_contain_text('3食目')
            third.get_by_role('button',name='ひとつ前の食事と入れ替え').click()
            expect(third).to_contain_text('2食目')
            after_photo = backup(p2)
            assert sorted(m['mealNumber'] for m in after_photo['meals']) == [1,2,3]
            assert len(after_photo['foods']) == 2
            assert not errors, errors
            browser.close()
            print('PASS: IndexedDB v1 migration, existing backups, JSON/CSV UI, JST join, editable photo estimates, repeated imports, default food, partial totals, private field filtering, no data requests, atomic restore.')
    finally:
        server.shutdown()
        server.server_close()
if __name__ == '__main__':
    run()
