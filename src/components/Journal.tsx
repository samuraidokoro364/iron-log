import PhotoMeal from './PhotoMeal';
import SleepHistory from './SleepHistory';
import SleepSource from './SleepSource';
import { download } from './download';
import { useCallback, useEffect, useRef, useState } from 'react';
import { inputs, jst, totals, type Input, type Meal } from '../analysis/model.mjs';
import { importJournal, readJournal, swapMealOrder } from '../db';
import MealEditor, { Totals } from './MealEditor';

type Records = Awaited<ReturnType<typeof readJournal>>;

const today = () => jst(new Date()).slice(0, 10);
export default function Journal({ section }: { section: 'meals' | 'sleep' }) {
    const [records, setRecords] = useState<Records | null>(null),
        [day, setDay] = useState(today);
    const [error, setError] = useState(''),
        [message, setMessage] = useState('');
    const [editor, setEditor] = useState<Meal | 'new' | 'template' | null>(null);
    const [initial, setInitial] = useState<Meal>();
    const [panel, setPanel] = useState<'photo' | 'favorites' | null>(null);
    const [preview, setPreview] = useState<Input | null>(null),
        [working, setWorking] = useState(false);
    const fileRequest = useRef(0);
    const reload = useCallback(async () => setRecords(await readJournal()), []);
    useEffect(() => {
        const refresh = () => {
            reload().catch((e) => setError(e.message));
        };
        refresh();
        window.addEventListener('iron-sleep-updated', refresh);
        window.addEventListener('iron-meals-updated', refresh);
        return () => {
            window.removeEventListener('iron-sleep-updated', refresh);
            window.removeEventListener('iron-meals-updated', refresh);
        };
    }, [reload]);
    async function readFile(file?: File) {
        const ticket = ++fileRequest.current;
        setPreview(null);
        setError('');
        setMessage('');
        if (!file) return;
        try {
            const parsed = inputs(await file.text(), /\.csv$/i.test(file.name) ? 'csv' : 'json');
            if (!parsed[section]?.length) throw Error('このタブに対応する記録がありません。');
            if (ticket === fileRequest.current) setPreview({ [section]: parsed[section] });
        } catch (e) {
            if (ticket === fileRequest.current) setError((e as Error).message);
        }
    }
    async function commit() {
        if (!preview || working) return;
        setWorking(true);
        try {
            await importJournal(preview);
            await reload();
            const first = preview.sleep?.[0] ?? preview.meals?.[0];
            if (first) setDay(first.dateJst);
            setPreview(null);
            setMessage('取り込みました。同じIDの記録は更新されます。');
            setError('');
        } catch (e) {
            setError((e as Error).message);
        } finally {
            setWorking(false);
        }
    }
    if (!records) return <p role="status">{error || '記録を読み込み中…'}</p>;

    const meals = records.meals.filter((m) => m.dateJst === day).sort((a,b) => (a.mealNumber ?? 0) - (b.mealNumber ?? 0));
    const nextNumber = meals.reduce((max,m) => Math.max(max,m.mealNumber ?? 0),meals.length) + 1;
    function close() {
        setEditor(null);
        setInitial(undefined);
    }

    if (editor)
        return (
            <div className="journal">
                <MealEditor
                    day={day}
                    favorites={records.foods}
                    original={typeof editor === 'object' ? editor : undefined}
                    initial={initial}
                    number={nextNumber}
                    templateOnly={editor === 'template'}
                    onCancel={close}
                    onFood={(f) =>
                        setRecords(
                            (prev) =>
                                prev && {
                                    ...prev,
                                    foods: [...prev.foods.filter((row) => row.id !== f.id), f],
                                },
                        )
                    }
                    onSaved={(d) => {
                        setDay(d);
                        close();
                        setPanel(null);
                        reload().catch((e) => setError(e.message));
                        setMessage('食事を保存しました。');
                    }}
                />
            </div>
        );
    return (
        <div className="journal">
            <section className="form-section">
                <h2>{section === 'meals' ? '食事の記録' : '睡眠の記録'}</h2>
                {section === 'sleep' && <SleepHistory rows={records.sleep} />}
                {section === 'meals' && (
                    <>
                        <label>食べた日（JST）
                            <input type="date" value={day} onChange={e => { if (e.target.value) setDay(e.target.value); }} />
                        </label>
                        <h3>{nextNumber}食目を追加</h3>
                        <div className="meal-choices">
                            <button aria-expanded={panel === 'photo'} onClick={() => setPanel(panel === 'photo' ? null : 'photo')}>写真で記録</button>
                            <button aria-expanded={panel === 'favorites'} onClick={() => setPanel(panel === 'favorites' ? null : 'favorites')}>いつもの食品から</button>
                            <button onClick={() => setEditor('new')}>手入力</button>
                        </div>
                        {panel === 'photo' && <PhotoMeal key={day + '/' + nextNumber} day={day} onEstimate={m => {
                            const existing = records.meals.find(row => row.id === m.id);
                            setInitial(m);
                            setEditor(existing ?? 'new');
                        }} />}
                        {panel === 'favorites' && <article>
                            <h3>いつもの食品</h3>
                            {!records.foods.length && <p>よく食べる食品を一度登録すると、次回から選ぶだけで記録できます。</p>}
                            <div className="journal-actions">{records.foods.map(f => <button key={f.id} onClick={() => {
                                setInitial({id:crypto.randomUUID(), dateJst:day, name:'食事', origin:'manual', source:'デフォルト食品',
                                    review:'pending', items:[{...f, id:crypto.randomUUID()}]});
                                setEditor('new');
                            }}>{f.name} {f.amount ?? ''}{f.unit}</button>)}</div>
                            <button onClick={() => setEditor('template')}>＋ 定番食品を登録</button>
                        </article>}
                        <h3>この日の食事</h3>
                        {!meals.length && <p>記録なし</p>}
                        {meals.map((m, index) => (
                            <article key={m.id}>
                                <b>{m.mealNumber ? m.mealNumber + '食目' : m.name}</b>{m.mealNumber && m.name !== '食事' && ' · ' + m.name} · {m.review === 'confirmed' ? '確認済み' : '要確認'}
                                <p>
                                    {m.items
                                        .map(
                                            (f) =>
                                                f.name +
                                                ' ' +
                                                (f.amount == null ? '量不明' : f.amount + (f.unit ?? '')),
                                        )
                                        .join('、')}
                                </p>
                                <details>
                                    <summary>この食事の栄養</summary>
                                    <Totals items={totals(m.items)} />
                                </details>
                                <div className="journal-actions">
                                    <button onClick={() => setEditor(m)}>編集・確認</button>
                                    {m.mealNumber && meals[index - 1]?.mealNumber && <button onClick={async () => {
                                        try { await swapMealOrder(m, meals[index - 1]); }
                                        catch (err) { setError((err as Error).message); }
                                        await reload();
                                    }}>ひとつ前の食事と入れ替え</button>}
                                </div>
                            </article>
                        ))}
                        {meals.some((m) => m.review === 'confirmed') && (
                            <>
                                <h3>日別栄養合計（確認済みの食事）</h3>
                                <Totals
                                    items={totals(
                                        meals
                                            .filter((m) => m.review === 'confirmed')
                                            .flatMap((m) => m.items),
                                    )}
                                />
                            </>
                        )}
                    </>
                )}
            </section>
            {section === 'sleep' && <SleepSource />}
            <details className="form-section">
                <summary>ファイルから取り込む</summary>
                <label>
                    {section === 'sleep' ? '睡眠のJSON・CSV' : '食事のJSON'}
                    <input
                        type="file"
                        accept={section === 'sleep' ? '.json,.csv' : '.json'}
                        disabled={working}
                        onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            void readFile(f);
                        }}
                    />
                </label>
                <p>
                    {section === 'sleep'
                        ? 'MuseのCSV自動更新は「設定・同期」で接続できます。'
                        : '取り込んだ食事は「編集・確認」で量と栄養を確認できます。'}
                </p>
                <details>
                    <summary>入力形式・ダミー例</summary>
                    {section === 'sleep' ? (
                        <>
                            <p>睡眠CSVは起床日・出典・判定方法が必須です。時刻には日付と時差を付けます。</p>
                            <button
                                onClick={() =>
                                    download(
                                        'dummy-sleep.csv',
                                        'id,dateJst,source,method,bedFrom,bedTo,wakeFrom,wakeTo,minutes,minMinutes,maxMinutes,evidence\r\ns-demo,2026-01-02,Muse,usage_gap,2026-01-01T23:00+09:00,2026-01-01T23:30+09:00,2026-01-02T06:30+09:00,2026-01-02T07:00+09:00,450,420,480,ダミーの欠測区間\r\n',
                                        'text/csv;charset=utf-8',
                                    )
                                }
                            >
                                睡眠CSV例を保存
                            </button>
                        </>
                    ) : (
                        <button
                            onClick={() =>
                                download(
                                    'dummy-estimate.json',
                                    JSON.stringify(
                                        {
                                            schema: 'iron-log.analysis',
                                            version: 1,
                                            timeZone: 'Asia/Tokyo',
                                            meals: [
                                                {
                                                    id: 'meal-demo',
                                                    dateJst: '2026-01-02',
                                                    name: '昼食',
                                                    source: 'ダミーの写真推定',
                                                    origin: 'photo',
                                                    items: [
                                                        {
                                                            id: 'food-demo',
                                                            name: '料理A',
                                                            amount: 100,
                                                            unit: 'g',
                                                            nutrients: [
                                                                {
                                                                    name: 'energy',
                                                                    unit: 'kcal',
                                                                    value: 150,
                                                                    low: 100,
                                                                    high: 200,
                                                                    source: 'ダミーの目視推定',
                                                                    status: 'estimated',
                                                                },
                                                            ],
                                                        },
                                                    ],
                                                },
                                            ],
                                        },
                                        null,
                                        2,
                                    ),
                                    'application/json',
                                )
                            }
                        >
                            食事JSON例を保存
                        </button>
                    )}
                </details>
                {preview && (
                    <article>
                        <p>
                            {section === 'sleep' ? '睡眠' : '食事'} {preview[section]?.length ?? 0} 件
                        </p>
                        <p>
                            同じIDは更新されます。
                            {section === 'meals' && '食事の変更分は要確認に戻ります。'}
                        </p>
                        <details>
                            <summary>取り込み内容</summary>
                            <pre>{JSON.stringify(preview, null, 2)}</pre>
                        </details>
                        <div className="journal-actions">
                            <button disabled={working} onClick={commit}>
                                取り込みを確定
                            </button>
                            <button disabled={working} onClick={() => setPreview(null)}>
                                取り消す
                            </button>
                        </div>
                    </article>
                )}
            </details>
            {error && <p role="alert">{error}</p>}
            {message && <p role="status">{message}</p>}
        </div>
    );
}
