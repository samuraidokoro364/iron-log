const schema = 'iron-log.analysis';
const timeZone = 'Asia/Tokyo';
const macros = { energy: 'kcal', protein: 'g', fat: 'g', carbohydrate: 'g' };
const kinds = ['sleep', 'meals', 'sets','bodyMetrics'];
const sleepColumns = [
    'id',
    'dateJst',
    'source',
    'method',
    'status',
    'bedFrom',
    'bedTo',
    'wakeFrom',
    'wakeTo',
    'minutes',
    'minMinutes',
    'maxMinutes',
    'evidence',
];
const methods = {
    usage_gap: 'estimated',
    measured: 'measured',
    self_report: 'reported',
    unknown: 'unknown',
};

function check(valid, message) {
    if (!valid) throw Error(message);
}
function label(value, field, limit = 300) {
    check(
        typeof value === 'string' && value.trim() && value.length <= limit,
        field + 'を確認してください。',
    );
    return value.trim();
}
function id(value) {
    check(
        typeof value === 'string' && /^[a-zA-Z0-9_.:-]{1,120}$/.test(value),
        'IDは英数字・ピリオド・コロン・ハイフン・アンダースコアで指定してください。',
    );
    return value;
}
function day(value) {
    check(
        typeof value === 'string' &&
            /^\d{4}-\d{2}-\d{2}$/.test(value) &&
            Number.isFinite(Date.parse(value)) &&
            new Date(value).toISOString().slice(0, 10) === value,
        'JSTの日付を確認してください。',
    );
    return value;
}
function number(value, field) {
    if (value == null || value === '') return null;
    check(
        (typeof value === 'number' || (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value))) &&
            Number.isFinite(Number(value)) &&
            Number(value) >= 0,
        field + 'は0以上の数値か空欄にしてください。',
    );
    return Number(value);
}
function jst(value) {
    return new Date(new Date(value).getTime() + 9 * 3600000).toISOString().replace('Z', '+09:00');
}
function instant(value) {
    if (value == null || value === '') return null;
    check(
        typeof value === 'string' &&
            /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(
                value,
            ) &&
            Number.isFinite(Date.parse(value)),
        '時刻には日付とタイムゾーン（+09:00 など）が必要です。',
    );
    day(value.slice(0, 10));
    return jst(value);
}
function ordered(values, field) {
    const known = values.filter((x) => x != null);
    check(
        known.every((x, i) => !i || known[i - 1] <= x),
        field + 'の範囲が逆転しています。',
    );
}
function unique(rows, key, field) {
    check(new Set(rows.map(key)).size === rows.length, field + 'が重複しています。');
    return rows;
}
function sleep(raw) {
    check(raw && typeof raw === 'object', '睡眠の形式を確認してください。');
    const dateJst = day(raw.dateJst);
    const source = label(raw.source, '睡眠の出典');
    const method = raw.method;
    check(typeof method === 'string' && Object.hasOwn(methods, method), '睡眠の判定方法を指定してください。');
    const isMuse = source.toLowerCase() === 'muse';
    check(raw.id || source === 'dot' || isMuse, '睡眠結果には安定したIDを指定してください。');
    const result = {
        id: id(raw.id || (isMuse ? 'muse-sleep-' : 'sleep-') + dateJst),
        dateJst,
        source,
        method,
        status: methods[method],
    };
    for (const k of ['bedFrom', 'bedTo', 'wakeFrom', 'wakeTo']) result[k] = instant(raw[k]);
    for (const k of ['minutes', 'minMinutes', 'maxMinutes']) result[k] = number(raw[k], k);
    ordered([result.minMinutes, result.minutes, result.maxMinutes], '睡眠分数');
    ordered([result.bedFrom, result.bedTo], '就寝');
    ordered([result.wakeFrom, result.wakeTo], '起床');
    ordered([result.bedFrom ?? result.bedTo, result.wakeTo ?? result.wakeFrom], '睡眠時刻');
    check(
        (!result.wakeFrom || result.wakeFrom.slice(0, 10) <= dateJst) &&
            (!result.wakeTo || result.wakeTo.slice(0, 10) >= dateJst),
        '起床日と起床範囲が一致しません。',
    );
    result.evidence = raw.evidence ? label(raw.evidence, '判定根拠', 2000) : null;
    return result;
}

function nutrient(raw) {
    check(raw && typeof raw === 'object', '栄養素の形式を確認してください。');
    const name = label(raw.name, '栄養素名', 100);
    let unit = label(raw.unit, '栄養素の単位', 24);
    if (['μg', 'ug', 'mcg'].includes(unit)) unit = 'µg';
    if (Object.hasOwn(macros, name))
        check(unit === macros[name], name + 'の単位は' + macros[name] + 'です。');
    const value = number(raw.value, name);
    const low = number(raw.low, name),
        high = number(raw.high, name);
    ordered([low, value, high], name);
    const hasAmount = [value, low, high].some((n) => n !== null);
    const status = raw.status ?? (hasAmount ? 'estimated' : 'unknown');
    check(
        ['reported', 'estimated', 'unknown'].includes(status) &&
            (status === 'unknown') === !hasAmount &&
            (status !== 'reported' || (value != null && low == null && high == null)),
        name + 'の区分と値・範囲が一致しません。',
    );
    const source = hasAmount
        ? label(raw.source, name + 'の出典')
        : raw.source
          ? label(raw.source, '出典')
          : null;
    return { name, unit, value, low, high, status, source };
}
const grams = new Map([
    ['g', 1],
    ['mg', 0.001],
    ['µg', 0.000001],
]);
function mass(unit) {
    return grams.get(unit);
}
function nutrientKey(n) {
    return JSON.stringify([n.name, typeof mass(n.unit) === 'number' ? 'mass' : n.unit]);
}
function food(raw) {
    check(raw && typeof raw === 'object', '食品の形式を確認してください。');
    const amount = number(raw.amount, '食べた量');
    const unit = raw.unit ? label(raw.unit, '量の単位', 30) : null;
    check(amount === null || unit, '食べた量の単位を入力してください。');
    check(Array.isArray(raw.nutrients), '食品には nutrients 配列が必要です。');
    const nutrients = unique(raw.nutrients.map(nutrient), nutrientKey, '同じ食品の栄養素');
    for (const [name, unit] of Object.entries(macros)) {
        if (!nutrients.some((n) => n.name === name)) nutrients.push(nutrient({ name, unit }));
    }
    return { id: id(raw.id), name: label(raw.name, '料理／食材名'), amount, unit, nutrients };
}
function meal(raw) {
    check(raw && typeof raw === 'object', '食事の形式を確認してください。');
    check(Array.isArray(raw.items) && raw.items.length, '料理／食材を1件以上入力してください。');
    check(raw.mealNumber == null || (Number.isSafeInteger(raw.mealNumber) && raw.mealNumber > 0), '食事の順番を確認してください。');
    const origin = raw.origin ?? 'manual';
    check(['manual', 'photo', 'import'].includes(origin), '食事の記録方法を確認してください。');
    const review = raw.review ?? 'pending';
    check(['pending', 'confirmed'].includes(review), '食事の確認状態を確認してください。');
    return {
        id: id(raw.id),
        dateJst: day(raw.dateJst),
        name: label(raw.name ?? '食事', '食事名'),
        ...(raw.mealNumber == null ? {} : {mealNumber: raw.mealNumber}),
        origin,
        source: label(raw.source, '食事の出典'),
        review,
        items: unique(raw.items.map(food), (x) => x.id, '食材ID'),
    };
}
function workoutTime(recordedAt, timeZoneHint) {
    const raw = typeof recordedAt === 'string' ? recordedAt.replace(' ', 'T') : '';
    const local = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?$/.test(raw);
    try {
        if (/^\d{4}-\d{2}-\d{2}$/.test(raw))
            return { dateJst: day(raw), performedAt: null, timeStatus: 'date_only' };
        const performedAt = instant(local ? raw + '+09:00' : raw);
        if (performedAt)
            return {
                dateJst: performedAt.slice(0, 10),
                performedAt,
                timeStatus: local && timeZoneHint !== timeZone ? 'assumed_jst' : 'recorded',
            };
    } catch {
        /* Keep the set available even if an old timestamp is unreadable. */
    }
    return { dateJst: null, performedAt: null, timeStatus: 'unknown' };
}
function training(workouts) {
    const uniqueSets = new Map(workouts.map((row) => [row.id, row]));
    return [...uniqueSets.values()]
        .map((s) => ({
            id: s.id,
            source: 'iron-log',
            ...workoutTime(s.recordedAt, s.timeZone),
            exercise: s.exercise ?? null,
            setOrder: s.setOrder ?? null,
            weightKg: s.weightKg ?? null,
            reps: s.reps || null,
            repsStatus: s.reps > 0 ? 'recorded' : 'unknown',
        }))
        .sort(
            (a, b) =>
                (a.performedAt ?? '').localeCompare(b.performedAt ?? '') ||
                (a.setOrder ?? Infinity) - (b.setOrder ?? Infinity) ||
                a.id.localeCompare(b.id),
        );
}

function totals(items) {
    if (!items.length) return [];
    const groups = new Map();
    for (const [name, unit] of Object.entries(macros))
        groups.set(nutrientKey({ name, unit }), { name, unit, rows: [] });
    for (const item of items) {
        for (const n of item.nutrients) {
            const key = nutrientKey(n);
            if (!groups.has(key)) groups.set(key, { name: n.name, unit: n.unit, rows: [] });
            groups.get(key).rows.push(n);
        }
    }
    return [...groups.values()].map(({ name, unit, rows }) => {
        const known = rows.filter((n) => n.value !== null);
        const inUnit = (value, n) => value * (n.unit === unit ? 1 : mass(n.unit) / mass(unit));
        const rounded = (value) => Number(value.toPrecision(12));
        const value = known.length ? rounded(known.reduce((sum, n) => sum + inUnit(n.value, n), 0)) : null;
        // A total bound needs a bound (or a reported point) for every item.
        function bound(side) {
            if (rows.length !== items.length || !rows.some((n) => n[side] !== null)) return null;
            let sum = 0;
            for (const n of rows) {
                const amount = n[side] ?? (n.status === 'reported' ? n.value : null);
                if (amount === null) return null;
                sum += inUnit(amount, n);
            }
            return rounded(sum);
        }
        return {
            name,
            unit,
            value,
            low: bound('low'),
            high: bound('high'),
            knownItems: known.length,
            totalItems: items.length,
            coverage: !known.length ? 'unknown' : known.length < items.length ? 'partial' : 'complete',
            estimated: rows.some((n) => n.status === 'estimated'),
            sources: [...new Set(rows.map((n) => n.source).filter(Boolean))],
        };
    });
}
function analysis(store, workouts, selected) {
    const out = { schema, version: 1, timeZone };
    const days = new Map();
    for (const kind of kinds.filter((k) => selected.includes(k))) {
        const rows = kind === 'bodyMetrics' ? (store.bodyMetrics ?? []).map(m => ({
            id:m.id, ...workoutTime(m.recordedAt,m.timeZone), weightKg:m.weight ?? null,
            bodyFatPct:m.bodyFatPct ?? null, source:'iron-log'
        })) :
            kind === 'sets'
                ? training(workouts)
                : kind === 'sleep'
                  ? store.sleep.map(sleep)
                  : store.meals.filter((m) => m.review === 'confirmed').map(meal);
        out[kind] = rows;
        for (const r of rows) {
            if (!r.dateJst) continue;
            if (!days.has(r.dateJst)) days.set(r.dateJst, { dateJst: r.dateJst });
            const d = days.get(r.dateJst);
            (d[kind] ??= []).push(r);
        }
    }
    out.days = [...days.values()]
        .sort((a, b) => a.dateJst.localeCompare(b.dateJst))
        .map((d) => {
            const row = { dateJst: d.dateJst };
            for (const k of kinds.filter((k) => Object.hasOwn(out, k))) {
                row[k] = {
                    status: d[k]?.length ? 'recorded' : 'no_record',
                    ids: (d[k] ?? []).map((r) => r.id),
                };
            }
            if (row.meals) row.meals.nutrients = totals((d.meals ?? []).flatMap((m) => m.items));
            return row;
        });
    if (out.meals) out.meals = out.meals.map((m) => ({ ...m, nutrients: totals(m.items) }));
    return out;
}

function csvCell(value) {
    let s = String(value ?? '');
    if (typeof value === 'string' && /^(?:'|\s*[=+@-]|[\t\r\n])/.test(s)) s = "'" + s;
    return '"' + s.replaceAll('"', '""') + '"';
}
function csv(columns, rows) {
    return (
        '\uFEFF' +
        [columns, ...rows.map((r) => columns.map((c) => r[c]))]
            .map((row) => row.map(csvCell).join(','))
            .join('\r\n') +
        '\r\n'
    );
}
function exportCsv(out, kind) {
    let columns, rows;
    if (kind === 'sleep') {
        columns = sleepColumns;
        rows = out.sleep;
    }
    if (kind === 'bodyMetrics') {
        columns = ['id','dateJst','performedAt','timeStatus','weightKg','bodyFatPct','source'];
        rows = out.bodyMetrics;
    }
    if (kind === 'sets') {
        columns = [
            'id',
            'dateJst',
            'source',
            'performedAt',
            'timeStatus',
            'exercise',
            'setOrder',
            'weightKg',
            'reps',
            'repsStatus',
        ];
        rows = out.sets;
    }
    if (kind === 'meals') {
        columns = [
            'id',
            'dateJst',
            'mealNumber',
            'name',
            'source',
            'origin',
            'review',
            'itemId',
            'food',
            'amount',
            'amountUnit',
            'nutrient',
            'unit',
            'value',
            'low',
            'high',
            'status',
            'nutrientSource',
        ];
        rows = out.meals.flatMap((m) =>
            m.items.flatMap((f) => {
                return f.nutrients.map((n) => ({
                    ...m,
                    itemId: f.id,
                    food: f.name,
                    amount: f.amount,
                    amountUnit: f.unit,
                    nutrient: n.name,
                    unit: n.unit,
                    value: n.value,
                    low: n.low,
                    high: n.high,
                    status: n.status,
                    nutrientSource: n.source,
                }));
            }),
        );
    }
    if (kind === 'totals') {
        columns = [
            'dateJst',
            'level',
            'id',
            'nutrient',
            'unit',
            'value',
            'low',
            'high',
            'coverage',
            'knownItems',
            'totalItems',
            'estimated',
            'sources',
        ];
        const lines = (dateJst, level, id, ns) =>
            ns.map((n) => ({
                ...n,
                dateJst,
                level,
                id,
                nutrient: n.name,
                sources: JSON.stringify(n.sources),
            }));
        rows = [
            ...out.meals.flatMap((m) => lines(m.dateJst, 'meal', m.id, m.nutrients)),
            ...out.days.flatMap((d) => lines(d.dateJst, 'day', d.dateJst, d.meals.nutrients)),
        ];
    }
    check(rows && columns, '出力する記録を選択してください。');
    return csv(
        ['version', ...columns],
        rows.map((r) => ({ ...r, version: 1 })),
    );
}

function csvRows(text) {
    const rows = [],
        row = [];
    let cell = '',
        quoted = false,
        closed = false;
    text = text.replace(/^\uFEFF/, '');
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (quoted) {
            if (c !== '"') cell += c;
            else if (text[i + 1] === '"') {
                cell += '"';
                i++;
            } else {
                quoted = false;
                closed = true;
            }
        } else if (c === ',') {
            row.push(cell);
            cell = '';
            closed = false;
        } else if (c === '\r' || c === '\n') {
            if (c === '\r' && text[i + 1] === '\n') i++;
            row.push(cell);
            rows.push(row.splice(0));
            cell = '';
            closed = false;
        } else if (c === '"' && !cell && !closed) quoted = true;
        else {
            check(!closed && c !== '"', 'CSVの引用符を確認してください。');
            cell += c;
        }
    }
    check(!quoted, 'CSVの引用符が閉じていません。');
    if (row.length || cell || closed) {
        row.push(cell);
        rows.push(row);
    }
    return rows;
}
function inputs(text, format, allowEmptySleepCsv = false) {
    let data;
    if (format === 'csv') {
        const [header, ...lines] = csvRows(text);
        check(
            header &&
                ['dateJst', 'source', 'method'].every((k) => header.includes(k)) &&
                header.every((k) => [...sleepColumns, 'version'].includes(k)),
            '睡眠推定結果のCSVヘッダーを確認してください。',
        );
        unique(header, (x) => x, 'CSV列');
        data = {
            sleep: lines.map((line, index) => {
                check(line.length === header.length, (index + 2) + '行目：CSVの列数が一致しません。');
                const row = Object.fromEntries(header.map((k, i) => [k, line[i]]));
                if ('version' in row) {
                    check(row.version === '1', '未対応のCSVバージョンです。');
                    for (const k of header) row[k] = row[k].replace(/^'(?='|\s*[=+@-]|[\t\r\n])/, '');
                }
                try { return sleep(row); } catch (err) { throw Error((index + 2) + '行目：' + err.message); }
            }),
        };
    } else {
        data = JSON.parse(text.replace(/^\uFEFF/, ''));
        check(
            data?.schema === schema && data.version === 1 && data.timeZone === timeZone,
            'iron-log.analysis v1 / Asia/Tokyo のJSONが必要です。',
        );
    }
    const result = {};
    for (const [k, parse] of [
        ['sleep', sleep],
        ['meals', meal],
    ]) {
        if (!(k in data)) continue;
        check(Array.isArray(data[k]), k + 'は配列で指定してください。');
        result[k] = unique(data[k].map(parse), (r) => r.id, '取り込みID');
    }
    check((allowEmptySleepCsv && format === 'csv' && result.sleep) || result.sleep?.length || result.meals?.length, '取り込める睡眠・食事がありません。');
    return result;
}
// Approval only survives a re-import if the nutritional record is identical.
function reviewImport(m, previous) {
    if (previous && JSON.stringify(meal({ ...previous, review: m.review })) === JSON.stringify(m))
        return previous;
    return { ...m, review: 'pending' };
}

export {
    schema,
    timeZone,
    macros,
    sleep,
    meal,
    food,
    jst,
    totals,
    analysis,
    training,
    workoutTime,
    exportCsv,
    inputs,
    reviewImport,
};
