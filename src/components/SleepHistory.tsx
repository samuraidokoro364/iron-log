import { useEffect, useState } from 'react';
import type { Sleep } from '../analysis/model.mjs';
import { syncState } from '../sync/device';

const methods = {usage_gap:'使用記録の欠測から推定', measured:'実測', self_report:'自己申告', unknown:'不明'};
const time = (s: string | null) => s?.slice(0,16).replace('T',' ') ?? '不明';
export default function SleepHistory({rows}: {rows:Sleep[]}) {
    const [filter, setFilter] = useState('');
    const [state, setState] = useState(syncState);
    useEffect(() => {
        const refresh = () => setState(syncState());
        window.addEventListener('iron-drive-status', refresh);
        window.addEventListener('storage', refresh);
        return () => {
            window.removeEventListener('iron-drive-status', refresh);
            window.removeEventListener('storage', refresh);
        };
    }, []);
    const cfg = state.config;
    const history = rows.filter(s => !filter || s.dateJst === filter)
        .sort((a,b) => b.dateJst.localeCompare(a.dateJst) || a.id.localeCompare(b.id));
    return <>
        <section className="sync-summary">
            <strong>Museの睡眠CSV</strong>
            <p>{!cfg?.readSleep ? '自動同期はオフです。「設定・同期」で有効にできます。' :
                !state.connected ? '自動同期は停止中です。「設定・同期」でGoogle Driveに再接続してください。' :
                cfg.sleepError ? '取り込みに失敗しました。' : '自動同期中 · 画面を開いている間、1分ごとに確認します。'}</p>
            {cfg?.sleepCheckedAt && <p>最終確認（JST） {new Date(cfg.sleepCheckedAt).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo'})}</p>}
            {cfg?.sleepRows != null && <p>前回読み込んだCSV　{cfg.sleepRows}件</p>}
            {cfg?.readSleep && cfg.sleepError && <p role="alert">{cfg.sleepError}</p>}
        </section>
        <h3>睡眠履歴（起床日の新しい順）</h3>
        <details><summary>日付で絞り込む{filter && ' · ' + filter}</summary>
            <label>起床日（JST）<input type="date" value={filter} onChange={e => setFilter(e.target.value)} /></label>
            {filter && <button onClick={() => setFilter('')}>すべての日を表示</button>}
        </details>
        {!history.length && <p>{filter ? 'この起床日の記録はありません。' : 'まだ睡眠の記録がありません。'}</p>}
        {history.map(s => <article key={s.id}>
            <time dateTime={s.dateJst}>{s.dateJst}</time>
            <b className="sleep-duration">{s.minutes == null ? '睡眠時間不明' : s.minutes + ' 分'}</b>
            <p>{methods[s.method]} · {s.source}</p>
            <details><summary>時間の幅と判定根拠</summary>
                <p>下限 {s.minMinutes ?? '不明'} ／ 上限 {s.maxMinutes ?? '不明'} 分</p>
                <p>就寝 {time(s.bedFrom)} ～ {time(s.bedTo)}<br/>起床 {time(s.wakeFrom)} ～ {time(s.wakeTo)}</p>
                <p>判定根拠　{s.evidence ?? '不明'}</p>
            </details>
        </article>)}
    </>;
}
