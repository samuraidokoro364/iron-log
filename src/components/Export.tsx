import { useState } from 'react';
import { analysis, exportCsv, jst, type CsvKind, type Kind } from '../analysis/model.mjs';
import { readJournal } from '../db';
import { download } from './download';
export const kindLabels = { bodyMetrics: '体組成', sets: '筋トレ', meals: '食事', sleep: '睡眠' };
export default function ExportPanel() {
    const [selected, setSelected] = useState<Kind[]>([]);
    const [error, setError] = useState('');
    async function output(kind: 'json' | CsvKind) {
        try {
            const latest = await readJournal();
            const out = analysis(latest, latest.workouts, selected);
            const json = kind === 'json';
            download(
                'iron-log-analysis-v1-' +
                    kind +
                    '-' +
                    jst(new Date()).slice(0, 10) +
                    (json ? '.json' : '.csv'),
                json ? JSON.stringify(out, null, 2) : exportCsv(out, kind),
                json ? 'application/json' : 'text/csv;charset=utf-8',
            );
            setError('');
        } catch (e) {
            setError((e as Error).message);
        }
    }
    return (
        <div className="journal">
            <section className="form-section">
                <h2>分析用エクスポート</h2>
                <p>出力する項目を選んでください。対象は全期間です。食事は確認済みの記録を含みます。</p>
                <div className="journal-actions">
                    {(Object.keys(kindLabels) as Kind[]).map((k) => (
                        <label key={k} className="journal-check">
                            <input
                                type="checkbox"
                                checked={selected.includes(k)}
                                onChange={(e) =>
                                    setSelected(
                                        e.target.checked
                                            ? [...selected, k]
                                            : selected.filter((x) => x !== k),
                                    )
                                }
                            />
                            {kindLabels[k]}
                        </label>
                    ))}
                </div>
                <button className="btn-primary" disabled={!selected.length} onClick={() => output('json')}>
                    選択項目をJSONで保存
                </button>
                <div className="journal-actions">
                    {selected.map((k) => (
                        <button key={k} onClick={() => output(k)}>
                            {kindLabels[k]}CSV
                        </button>
                    ))}
                    {selected.includes('meals') && (
                        <button onClick={() => output('totals')}>栄養合計CSV</button>
                    )}
                </div>
            </section>
            {error && <p role="alert">{error}</p>}
        </div>
    );
}
