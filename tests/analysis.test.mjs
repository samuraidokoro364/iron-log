import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
    analysis,
    exportCsv,
    food,
    inputs,
    meal,
    sleep,
    totals,
    training,
    workoutTime,
} from '../src/analysis/model.mjs';

const dateJst = '2026-01-02';
const base = { schema: 'iron-log.analysis', version: 1, timeZone: 'Asia/Tokyo' };
const sleepInput = {
    id: 's-demo',
    dateJst,
    source: 'dot-demo',
    method: 'usage_gap',
    bedFrom: '2026-01-01T14:00Z',
    bedTo: '2026-01-01T23:30+09:00',
    wakeFrom: '2026-01-01T21:30Z',
    wakeTo: '2026-01-01T22:00Z',
    minutes: null,
    minMinutes: 420,
    maxMinutes: 480,
    evidence: '="a,b"\n欠測',
};
const item = (id, nutrients) => food({ id, name: 'デモ食品', amount: 100, unit: 'g', nutrients });
const entry = meal({
    id: 'm',
    dateJst,
    name: '朝食',
    origin: 'photo',
    source: 'ダミー画像の推定',
    review: 'confirmed',
    items: [
        item('a', [
            {
                name: 'energy',
                unit: 'kcal',
                value: 120,
                low: 110,
                high: 140,
                source: 'ダミー写真',
                status: 'estimated',
            },
            { name: '鉄', unit: 'mg', value: 2, status: 'reported', source: 'テスト表示' },
        ]),
        item('b', [{ name: '鉄', unit: 'µg', value: 500, status: 'reported', source: 'テスト成分表' }]),
    ],
});
const workout = {
    id: 'w',
    recordedAt: '2026-01-01T15:01Z',
    exercise: 'テスト',
    setOrder: 0,
    weightKg: 0,
    reps: 0,
    note: 'PRIVATE_NOTE',
};
const store = { sleep: [sleep(sleepInput)], meals: [entry] };
test('睡眠は起床日で結合し、欠測の推定・範囲・不明値を保持', () => {
    const o = analysis(store, [workout, workout], ['sleep', 'meals', 'sets']);
    assert.equal(o.days.length, 1);
    assert.deepEqual(
        o.days.map((d) => [d.dateJst, d.sleep.ids, d.meals.ids, d.sets.ids]),
        [[dateJst, ['s-demo'], ['m'], ['w']]],
    );
    assert.equal(o.sleep[0].bedFrom, '2026-01-01T23:00:00.000+09:00');
    assert.equal(o.sleep[0].minutes, null);
    assert.equal(o.sleep[0].status, 'estimated');
    assert.equal(o.sets[0].reps, null);
    assert.equal(o.sets[0].weightKg, 0);
    assert.equal(o.sets[0].setOrder, 0);
    assert.equal(sleep({ ...sleepInput, method: 'measured' }).status, 'measured');
});
test('未記録の日と未選択の項目は分析データで区別する', () => {
    const other = sleep({ ...sleepInput, id: 's2', dateJst: '2026-01-03', wakeFrom: null, wakeTo: null });
    const o = analysis({ ...store, sleep: [other] }, [], ['sleep', 'sets', 'meals']);
    assert.equal(o.days[1].sets.status, 'no_record');
    assert.equal(o.days[1].meals.status, 'no_record');
    const only = analysis(store, [workout], ['sets']);
    assert.deepEqual(Object.keys(only).sort(), ['schema', 'version', 'timeZone', 'sets', 'days'].sort());
    assert.ok(!JSON.stringify(only).includes('PRIVATE_NOTE'));
    assert.ok(!Object.hasOwn(only.days[0], 'meals'));
    assert.equal(
        analysis({ sleep: [], meals: [{ ...entry, review: 'pending' }] }, [], ['meals']).meals.length,
        0,
    );
});
test('ゼロ、未知、一部のみ、微量栄養素の質量換算、出典・推定', () => {
    const ns = totals(entry.items);
    const get = (n) => ns.find((r) => r.name === n);
    assert.deepEqual(
        [get('energy').value, get('energy').coverage, get('energy').estimated],
        [120, 'partial', true],
    );
    assert.deepEqual([get('鉄').value, get('鉄').unit, get('鉄').coverage], [2.5, 'mg', 'complete']);
    assert.deepEqual(get('鉄').sources, ['テスト表示', 'テスト成分表']);
    assert.equal(get('protein').value, null);
    assert.equal(get('fat').coverage, 'unknown');
    assert.deepEqual(totals([]), []);
    const zero = totals([
        item('z', [{ name: 'fat', unit: 'g', value: 0, source: '表示', status: 'reported' }]),
    ]).find((n) => n.name === 'fat');
    assert.equal(zero.value, 0);
    assert.equal(zero.coverage, 'complete');
});
test('睡眠CSVのBOM、引用符、改行、空欄を往復。生のカレンダー項目は出力しない', () => {
    const source = { ...sleepInput, rawCalendar: 'PRIVATE_EVENT' };
    const data = inputs(JSON.stringify({ ...base, sleep: [source] }), 'json');
    const out = analysis({ sleep: data.sleep, meals: [] }, [], ['sleep']);
    const csv = exportCsv(out, 'sleep');
    assert.ok(!csv.includes('PRIVATE_EVENT'));
    assert.ok(csv.includes("'="));
    assert.deepEqual(inputs(csv, 'csv'), data);
    assert.equal(inputs('dateJst,method,source\n2026-01-02,unknown,dot', 'csv').sleep[0].minutes, null);
    assert.equal(
        inputs('dateJst,method,source\n2026-01-02,unknown,dot', 'csv').sleep[0].id,
        'sleep-2026-01-02',
    );
});
test('旧版の時刻と n の由来を明示し、セット順の欠落を補作しない', () => {
    assert.equal(workoutTime('2026-01-02 00:01').timeStatus, 'assumed_jst');
    assert.equal(workoutTime('2026-01-02 00:01', 'Asia/Tokyo').timeStatus, 'recorded');
    assert.deepEqual(workoutTime('2026-01-02'), { dateJst, performedAt: null, timeStatus: 'date_only' });
    assert.equal(workoutTime('bad').performedAt, null);
    const w = training([{ ...workout, setOrder: undefined, reps: 8 }])[0];
    assert.equal(w.setOrder, null);
    assert.equal(w.reps, 8);
});
test('矛盾する日付・範囲・出典なし、不正CSV、未知の版、重複IDを拒否', () => {
    for (const patch of [
        { dateJst: '2026-02-31' },
        { method: 'raw' },
        { minutes: 999 },
        { bedFrom: '2026-01-01T23:00' },
        { wakeFrom: '2026-01-04T09:00Z' },
    ])
        assert.throws(() => sleep({ ...sleepInput, ...patch }));
    assert.throws(() => item('x', [{ name: 'iron', unit: 'mg', value: 1 }]));
    assert.throws(() => item('x', [{ name: 'energy', unit: 'kcal', value: 0, status: 'unknown' }]));
    assert.throws(() => inputs(JSON.stringify({ ...base, sleep: [sleepInput, sleepInput] }), 'json'));
    assert.throws(() => inputs(JSON.stringify({ ...base, version: 2 }), 'json'));
    assert.throws(() => inputs('dateJst,method,source\n"2026-01-02,dot', 'csv'));
    assert.throws(() => inputs('dateJst,method,source\n2026-01-02,dot', 'csv'));
});
test('食事JSONの往復と明細・集計CSVの列', () => {
    const o = analysis(store, [workout], ['sleep', 'meals', 'sets']);
    assert.deepEqual(inputs(JSON.stringify(o), 'json').meals, [entry]);
    const ns = exportCsv(o, 'meals');
    assert.ok(ns.includes('nutrientSource'));
    assert.ok(ns.includes('"unknown"'));
    const sum = exportCsv(o, 'totals');
    assert.ok(sum.includes('"day"'));
    assert.ok(sum.includes('"meal"'));
    assert.ok(sum.includes('"partial"'));
    assert.ok(!exportCsv(o, 'sets').includes('PRIVATE_NOTE'));
});

test('体組成は選択時だけCSV・日別JSONに含め、Museの起床日IDはdotと区別する', () => {
    const row = {id:'m1',recordedAt:'2026-01-01T15:05:00Z',weight:70,bodyFatPct:null,note:'private'};
    const store = {sleep:[],meals:[],bodyMetrics:[row]};
    assert.ok(!('bodyMetrics' in analysis(store,[],['sleep'])));
    const result = analysis(store,[],['bodyMetrics']);
    assert.deepEqual(result.days[0].bodyMetrics.ids,['m1']);
    assert.equal(result.days[0].dateJst,dateJst);
    assert.equal(result.bodyMetrics[0].bodyFatPct,null);
    assert.ok(!exportCsv(result,'bodyMetrics').includes('private'));
    assert.equal(sleep({...sleepInput,id:null,source:'Muse'}).id,'muse-sleep-'+dateJst);
});
