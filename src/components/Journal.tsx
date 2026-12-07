import SleepSource from './SleepSource';
import { download } from './download';
import { useCallback, useEffect, useRef, useState } from 'react';
import { inputs, jst, totals, type Input, type Meal } from '../analysis/model.mjs';
import { importJournal, readJournal } from '../db';
import MealEditor, { Totals } from './MealEditor';

type Records = Awaited<ReturnType<typeof readJournal>>;

const methodLabels = {
    usage_gap: '使用記録の欠測から推定',
    measured: '実測',
    self_report: '自己申告',
    unknown: '不明',
};
const today = () => jst(new Date()).slice(0, 10);
const clock = (value: string | null) => (value ? value.slice(0, 16).replace('T', ' ') : '不明');

export default function Journal({ section }: { section: 'meals' | 'sleep' }) {
    const [records, setRecords] = useState<Records | null>(null),
        [day, setDay] = useState(today);
    const [error, setError] = useState(''),
        [message, setMessage] = useState('');
    const [editor, setEditor] = useState<Meal | 'new' | null>(null);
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
        return () => window.removeEventListener('iron-sleep-updated', refresh);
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
    const sleeps = records.sleep.filter((s) => s.dateJst === day);
    const meals = records.meals.filter((m) => m.dateJst === day);

    if (editor)
        return (
            <div className="journal">
                <MealEditor
                    day={day}
                    favorites={records.foods}
                    original={editor === 'new' ? undefined : editor}
                    onCancel={() => setEditor(null)}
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
                        setEditor(null);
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
                <label>
                    {section === 'sleep' ? '起床日（JST）' : '食べた日（JST）'}
                    <input type="date" value={day} onChange={(e) => setDay(e.target.value)} />
                </label>
                {section === 'sleep' && (
                    <>
                        {!sleeps.length && <p>記録なし</p>}
                        {sleeps.map((s) => (
                            <article key={s.id}>
                                <b>
                                    {s.minutes ?? '不明'} {s.minutes !== null && '分'}
                                </b>
                                （下限 {s.minMinutes ?? '不明'} ／ 上限 {s.maxMinutes ?? '不明'} 分）
                                <p>
                                    {methodLabels[s.method]} · {s.source}
                                </p>
                                <p>
                                    就寝 {clock(s.bedFrom)} ～ {clock(s.bedTo)}
                                    <br />
                                    起床 {clock(s.wakeFrom)} ～ {clock(s.wakeTo)}
                                </p>
                                <p>判定根拠　{s.evidence ?? '不明'}</p>
                            </article>
                        ))}
                    </>
                )}
                {section === 'meals' && (
                    <>
                        {!meals.length && <p>記録なし</p>}
                        {meals.map((m) => (
                            <article key={m.id}>
                                <b>{m.name}</b> · {m.review === 'confirmed' ? '確認済み' : '要確認'}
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
                                <button onClick={() => setEditor(m)}>編集・確認</button>
                            </article>
                        ))}
                        <button onClick={() => setEditor('new')}>＋ 食事を記録</button>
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
            <section className="form-section">
                <h2>推定結果の取り込み</h2>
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
            </section>
            {error && <p role="alert">{error}</p>}
            {message && <p role="status">{message}</p>}
        </div>
    );
}
