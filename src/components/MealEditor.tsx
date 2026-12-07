import { useEffect, useState } from 'react';
import { food, macros, meal, type Meal, type Food, type Nutrient } from '../analysis/model.mjs';
import { saveFood, saveMeal } from '../db';

const names: Record<string, string> = {
    energy: 'エネルギー',
    protein: 'たんぱく質',
    fat: '脂質',
    carbohydrate: '炭水化物',
};
const displayName = (key: string) => Object.prototype.hasOwnProperty.call(names, key) ? names[key] : key;
const emptyValue = (name: string, unit: string): Nutrient => ({
    name,
    unit,
    value: null,
    low: null,
    high: null,
    source: null,
    status: 'unknown',
});
function blankFood(): Food {
    return {
        id: crypto.randomUUID(),
        name: '',
        amount: null,
        unit: 'g',
        nutrients: Object.entries(macros).map(([n, u]) => emptyValue(n, u)),
    };
}
function editable(item: Food): Food {
    return {
        ...item,
        nutrients: [
            ...item.nutrients,
            ...Object.entries(macros)
                .filter(([n]) => !item.nutrients.some((v) => v.name === n))
                .map(([n, u]) => emptyValue(n, u)),
        ],
    };
}
function portion(item: Food, multiplier: number) {
    const scale = (n: number | null) => (n === null ? null : Number((n * multiplier).toPrecision(10)));
    return {
        ...item,
        nutrients: item.nutrients.map((n) => ({
            ...n,
            value: scale(n.value),
            low: scale(n.low),
            high: scale(n.high),
        })),
    };
}
export function Totals({ items }: { items: import('../analysis/model.mjs').Total[] }) {
    return (
        <dl className="journal-totals">
            {items.map((n) => (
                <div key={n.name + '/' + n.unit}>
                    <dt>{displayName(n.name)}</dt>
                    <dd>
                        {n.value == null ? '不明' : n.value + ' ' + n.unit}
                        {(n.low !== null || n.high !== null) && (
                            <small>
                                下限 {n.low ?? '不明'} ／ 上限 {n.high ?? '不明'} {n.unit}
                            </small>
                        )}
                        {n.coverage === 'partial' && (
                            <small>
                                一部のみ（{n.knownItems}/{n.totalItems}品）
                            </small>
                        )}
                        {n.estimated && <small>推定を含む</small>}
                    </dd>
                </div>
            ))}
        </dl>
    );
}
type Props = {
    day: string;
    original?: Meal;
    favorites: Food[];
    onSaved: (dateJst: string) => void;
    onCancel: () => void;
    onFood: (f: Food) => void;
};
export default function MealEditor({ day, original, favorites, onSaved, onCancel, onFood }: Props) {
    const [draft, setDraft] = useState<Meal>(() =>
        original
            ? { ...original, items: original.items.map(editable) }
            : {
                  id: crypto.randomUUID(),
                  dateJst: day,
                  name: '',
                  origin: 'manual',
                  source: '手入力',
                  review: 'pending',
                  items: [blankFood()],
              },
    );
    const [error, setError] = useState(''),
        [message, setMessage] = useState(''),
        [busy, setBusy] = useState(false);
    const [referencePortions, setReferencePortions] = useState<Record<string, Food>>({});
    const [image, setImage] = useState<File | null>(null),
        [preview, setPreview] = useState('');
    useEffect(() => {
        if (!image) {
            setPreview('');
            return;
        }
        const url = URL.createObjectURL(image);
        setPreview(url);
        return () => URL.revokeObjectURL(url);
    }, [image]);
    const update = (data: Partial<Meal>) => setDraft((prev) => ({ ...prev, ...data }));
    function updateFood(i: number, patch: Partial<Food>) {
        setDraft((prev) => ({
            ...prev,
            items: prev.items.map((f, j) => (i === j ? { ...f, ...patch } : f)),
        }));
    }
    function updateValue(i: number, j: number, patch: Partial<Nutrient>) {
        const item = draft.items[i];
        updateFood(i, {
            nutrients: item.nutrients.map((n, k) => {
                if (j !== k) return n;
                const next = { ...n, ...patch };
                if ([next.value, next.low, next.high].every((v) => v === null)) next.status = 'unknown';
                else if (
                    next.low !== null ||
                    next.high !== null ||
                    (draft.origin === 'photo' && !next.source)
                )
                    next.status = 'estimated';
                else if (next.status === 'unknown') next.status = 'estimated';
                return next;
            }),
        });
    }
    function addFavorite(id: string) {
        const template = favorites.find((f) => f.id === id);
        if (template) {
            const copy = editable({ ...structuredClone(template), id: crypto.randomUUID() });
            setReferencePortions((prev) => ({ ...prev, [copy.id]: copy }));
            update({
                items:
                    draft.items.length === 1 &&
                    !draft.items[0].name &&
                    draft.items[0].amount === null &&
                    draft.items[0].nutrients.every((n) => n.status === 'unknown')
                        ? [copy]
                        : [...draft.items, copy],
            });
        }
    }
    async function save(confirmed: boolean) {
        setError('');
        setBusy(true);
        try {
            const record = meal({ ...draft, review: confirmed ? 'confirmed' : 'pending' });
            await saveMeal(record, original);
            onSaved(record.dateJst);
        } catch (e) {
            setError(String(e instanceof Error ? e.message : e));
        } finally {
            setBusy(false);
        }
    }
    return (
        <section className="form-section journal-editor">
            <h2>{original ? '食事を編集' : '食事を記録'}</h2>
            <label>
                食べた日（JST）
                <input
                    type="date"
                    value={draft.dateJst}
                    onChange={(e) => update({ dateJst: e.target.value })}
                />
            </label>
            <label>
                食事名
                <input
                    value={draft.name}
                    placeholder="朝食、昼食など"
                    onChange={(e) => update({ name: e.target.value })}
                />
            </label>
            <label>
                食事の出典
                <input value={draft.source} onChange={(e) => update({ source: e.target.value })} />
            </label>
            <details>
                <summary>写真を見ながら入力</summary>
                <label>
                    端末内で表示する写真
                    <input
                        type="file"
                        accept="image/*"
                        onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (!f) return;
                            setImage(f);
                            update({
                                origin: 'photo',
                                source: draft.source === '手入力' ? '食事写真を目視' : draft.source,
                            });
                        }}
                    />
                </label>
                <p>写真はこの編集画面でだけ表示します。量や油は分かる範囲で入力してください。</p>
                {preview && <img className="meal-photo" alt="入力中の食事" src={preview} />}
            </details>
            {favorites.length > 0 && (
                <label>
                    デフォルト食品から追加
                    <select value="" onChange={(e) => addFavorite(e.target.value)}>
                        <option value="">食品を選択</option>
                        {favorites.map((f) => (
                            <option key={f.id} value={f.id}>
                                {f.name}（{f.amount ?? '不明'} {f.unit}）
                            </option>
                        ))}
                    </select>
                </label>
            )}
            <datalist id="nutrient-sources">
                <option>栄養成分表示</option>
                <option>食事写真を目視</option>
                <option>日本食品標準成分表（版・食品番号を追記）</option>
            </datalist>
            {draft.items.map((f, i) => (
                <fieldset key={f.id}>
                    <legend>料理／食材 {i + 1}</legend>
                    <label>
                        料理／食材名
                        <input value={f.name} onChange={(e) => updateFood(i, { name: e.target.value })} />
                    </label>
                    <div className="journal-row">
                        <label>
                            食べた量
                            <input
                                type="number"
                                min="0"
                                step="any"
                                value={f.amount ?? ''}
                                onChange={(e) =>
                                    updateFood(i, {
                                        amount: e.target.value === '' ? null : e.target.valueAsNumber,
                                    })
                                }
                            />
                        </label>
                        <label>
                            量の単位
                            <input
                                value={f.unit ?? ''}
                                onChange={(e) => updateFood(i, { unit: e.target.value })}
                            />
                        </label>
                    </div>
                    <p>栄養は食べた量の合計を入力します。空欄は不明です。</p>
                    {f.nutrients.map((n, j) => (
                        <details
                            key={j}
                            className="nutrient-entry"
                            ref={(node) => {
                                if (node && !n.name) node.open = true;
                            }}
                        >
                            <summary>
                                {displayName(n.name) || '栄養素'}{' '}
                                <span>{n.value === null ? '不明' : n.value + ' ' + n.unit}</span>
                            </summary>
                            {!Object.prototype.hasOwnProperty.call(macros, n.name) && (
                                <div className="journal-row">
                                    <label>
                                        栄養素名
                                        <input
                                            value={n.name}
                                            onChange={(e) => updateValue(i, j, { name: e.target.value })}
                                        />
                                    </label>
                                    <label>
                                        栄養素の単位
                                        <input
                                            value={n.unit}
                                            onChange={(e) => updateValue(i, j, { unit: e.target.value })}
                                        />
                                    </label>
                                </div>
                            )}
                            <div className="journal-row">
                                {(['value', 'low', 'high'] as const).map((key, k) => (
                                    <label key={key}>
                                        {['値', '下限', '上限'][k]}（{n.unit}）
                                        <input
                                            type="number"
                                            min="0"
                                            step="any"
                                            value={n[key] ?? ''}
                                            onChange={(e) =>
                                                updateValue(i, j, {
                                                    [key]:
                                                        e.target.value === ''
                                                            ? null
                                                            : e.target.valueAsNumber,
                                                })
                                            }
                                        />
                                    </label>
                                ))}
                            </div>
                            <label>
                                栄養素の出典
                                <input
                                    list="nutrient-sources"
                                    placeholder="商品表示、成分表の版・食品番号、写真など"
                                    value={n.source ?? ''}
                                    onChange={(e) => updateValue(i, j, { source: e.target.value })}
                                />
                            </label>
                            <label>
                                値の区分
                                <select
                                    value={n.status}
                                    onChange={(e) =>
                                        updateValue(i, j, { status: e.target.value as Nutrient['status'] })
                                    }
                                >
                                    <option value="unknown">不明</option>
                                    <option value="reported">表示値・資料値</option>
                                    <option value="estimated">推定</option>
                                </select>
                            </label>
                            {!Object.prototype.hasOwnProperty.call(macros, n.name) && (
                                <button
                                    onClick={() =>
                                        updateFood(i, { nutrients: f.nutrients.filter((_, k) => k !== j) })
                                    }
                                >
                                    栄養素を外す
                                </button>
                            )}
                        </details>
                    ))}
                    <div className="journal-actions">
                        <button
                            onClick={() =>
                                updateFood(i, { nutrients: [...f.nutrients, emptyValue('', 'mg')] })
                            }
                        >
                            ＋ ビタミン・ミネラル
                        </button>
                        {referencePortions[f.id]?.amount &&
                        referencePortions[f.id].unit === f.unit &&
                        f.amount != null ? (
                            <button
                                onClick={() => {
                                    const ref = referencePortions[f.id];
                                    updateFood(i, {
                                        nutrients: portion(ref, f.amount! / ref.amount!).nutrients,
                                    });
                                }}
                            >
                                デフォルト食品の分量から換算
                            </button>
                        ) : null}
                        {f.unit === 'g' && f.amount !== null && (
                            <button
                                onClick={() => {
                                    if (
                                        window.confirm(
                                            '入力済みの栄養値を100g当たりの値として、食べた量に換算しますか？',
                                        )
                                    )
                                        updateFood(i, portion(f, f.amount! / 100));
                                }}
                            >
                                100g当たりの値を換算
                            </button>
                        )}
                        <button
                            onClick={async () => {
                                try {
                                    const record = food(f);
                                    await saveFood(record);
                                    onFood(record);
                                    setError('');
                                    setMessage('デフォルト食品に保存しました。');
                                } catch (e) {
                                    setError((e as Error).message);
                                }
                            }}
                        >
                            デフォルト食品に保存
                        </button>
                        {draft.items.length > 1 && (
                            <button
                                onClick={() => update({ items: draft.items.filter((_, j) => i !== j) })}
                            >
                                食材を外す
                            </button>
                        )}
                    </div>
                </fieldset>
            ))}
            <button onClick={() => update({ items: [...draft.items, blankFood()] })}>＋ 料理／食材</button>
            {error && <p role="alert">{error}</p>}
            {message && <p role="status">{message}</p>}
            <div className="journal-actions">
                <button disabled={busy} className="btn-primary" onClick={() => save(true)}>
                    内容を確認して保存
                </button>
                <button disabled={busy} onClick={() => save(false)}>
                    下書き保存
                </button>
                <button disabled={busy} onClick={onCancel}>
                    閉じる
                </button>
            </div>
        </section>
    );
}
