import { useEffect, useState } from 'react';
import { connect, configure, disconnect, syncNow, syncState } from '../sync/device';
import { loadIdentity } from '../sync/drive';
import { kindLabels } from './Export';
import type { Kind } from '../analysis/model.mjs';

const driveLink = (id: string) => 'https://drive.google.com/file/d/' + encodeURIComponent(id) + '/view';
export default function DriveSettings() {
    const [state, setState] = useState(syncState);
    const { config, connected } = state;
    const [client, setClient] = useState(config?.clientId ?? import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '');
    const [ready, setReady] = useState(false),
        [busy, setBusy] = useState(false),
        [error, setError] = useState('');
    const [backup, setBackup] = useState(config?.backup ?? false),
        [readSleep, setSleep] = useState(config?.readSleep ?? false);
    const [readMeals, setMeals] = useState(!!config?.readMeals);
    const [share, setShare] = useState<Kind[]>(config?.share ?? []);
    useEffect(() => {
        const refresh = () => setState(syncState());
        window.addEventListener('iron-drive-status', refresh);
        window.addEventListener('storage', refresh);
        return () => {
            window.removeEventListener('iron-drive-status', refresh);
            window.removeEventListener('storage', refresh);
        };
    }, []);
    async function act(fn: () => Promise<unknown>) {
        setError('');
        setBusy(true);
        try {
            await fn();
        } catch (e) {
            setError((e as Error).message);
        } finally {
            setBusy(false);
            setState(syncState());
        }
    }
    const savedShare = JSON.stringify(config?.share ?? []);
    useEffect(() => {
        setBackup(config?.backup ?? false);
        setSleep(config?.readSleep ?? false);
        setMeals(!!config?.readMeals);
        setShare(JSON.parse(savedShare));
    }, [config?.backup, config?.readSleep, config?.readMeals, savedShare]);
    const validClient = /^[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(client.trim());
    return (
        <section className="journal form-section">
            <h2>この端末の同期</h2>
            <p>
                自分のGoogle
                Driveにこのブラウザ専用の非公開フォルダーを作ります。同期する項目を端末ごとに選べます。
            </p>
            {!connected && (
                <>
                    <details open={!client || undefined}>
                        <summary>Google認証の設定</summary>
                        <label>
                            ウェブ用OAuthクライアントID
                            <input
                                value={client}
                                onChange={(e) => setClient(e.target.value)}
                                disabled={!!config}
                            />
                        </label>
                        <p>
                            管理者がGoogle CloudでDrive
                            APIを有効にし、ウェブ用クライアントの承認済みJavaScript生成元に{' '}
                            {location.origin} を登録します。
                        </p>
                    </details>
                    {!ready ? (
                        <button
                            disabled={busy || !validClient}
                            onClick={() =>
                                act(async () => {
                                    await loadIdentity();
                                    setReady(true);
                                })
                            }
                        >
                            Google接続を準備
                        </button>
                    ) : (
                        <button
                            disabled={busy || !validClient}
                            onClick={() => act(() => connect(client.trim()))}
                        >
                            Google Drive に接続
                        </button>
                    )}
                </>
            )}
            {config && (
                <>
                    <p>
                        端末フォルダー　
                        <a
                            href={
                                'https://drive.google.com/drive/folders/' +
                                encodeURIComponent(config.folder)
                            }
                            target="_blank"
                            rel="noreferrer"
                        >
                            IRON LOG {config.id.slice(0, 8)} を開く
                        </a>
                    </p>
                    <p>
                        接続確認　
                        <a href={driveLink(config.probe)} target="_blank" rel="noreferrer">
                            ダミーJSON
                        </a>{' '}
                        の check をMuseとdotで読み、値「{config.probe.slice(-10)}」と一致するか確認します。
                    </p>
                    <fieldset disabled={!connected || busy}>
                        <legend>この端末だけの設定</legend>
                        <label className="journal-check">
                            <input
                                type="checkbox"
                                checked={readSleep}
                                onChange={(e) => setSleep(e.target.checked)}
                            />
                            Museの睡眠CSVを定期的に読み込む
                        </label>
                        <p>
                            Museの毎日のタスクで、この端末の{' '}
                            <a href={driveLink(config.csv)} rel="noreferrer" target="_blank">
                                sleep.csv
                            </a>{' '}
                            に睡眠タブの入力例と同じ列を書き込める場合に使います。同じ記録の訂正には同じIDを使います。
                        </p>
                        <details>
                            <summary>Museのルーティンに追加する指示</summary>
                            <p>
                                毎日の睡眠推定が終わったら、起床日と安定したIDを付けて、次の非公開CSVにも追記してください。訂正時は同じIDの行を更新し、ファイルIDと過去の行を保持してください。列名はファイルの先頭行に合わせ、sourceはMuse、欠測からの推定はmethodをusage_gap、不明な値は空欄にしてください。最初はダミー1件で書き込み権限を確認してください。
                            </p>
                            <code>{driveLink(config.csv)}</code>
                        </details>
                        <label className="journal-check">
                            <input
                                type="checkbox"
                                checked={backup}
                                onChange={(e) => setBackup(e.target.checked)}
                            />
                            全記録を非公開バックアップ
                        </label>
                        <p>
                            体組成・筋トレの備考・下書き・食品を含む復元用JSONをマイドライブ直下に端末別で保存します。
                        </p>
                        <label className="journal-check">
                            <input type="checkbox" checked={readMeals} onChange={e => setMeals(e.target.checked)} />
                            AIの食事推定を meals.json から読み込む
                        </label>
                        {config.readMeals && config.mealFile && <p><a href={driveLink(config.mealFile)} target="_blank" rel="noreferrer">この端末の meals.json</a> の更新を確認し、食事タブに下書きとして取り込みます。</p>}
                        <h3>AIに渡す項目</h3>
                        <p>
                            両方のAIでダミーを読めたら、渡したい項目を選んでください。選択内容で
                            analysis.json を更新します。
                        </p>
                        <div className="journal-actions">
                            {(Object.keys(kindLabels) as Kind[]).map((k) => (
                                <label className="journal-check" key={k}>
                                    <input
                                        type="checkbox"
                                        checked={share.includes(k)}
                                        onChange={(e) =>
                                            setShare(
                                                e.target.checked
                                                    ? [...share, k]
                                                    : share.filter((x) => x !== k),
                                            )
                                        }
                                    />
                                    {kindLabels[k]}
                                </label>
                            ))}
                        </div>
                        <button onClick={() => act(() => configure({ backup, readSleep, readMeals, share }, config))}>
                            同期設定を適用
                        </button>
                    </fieldset>
                    {config.reportHash && (
                        <p>
                            <a href={driveLink(config.report)} target="_blank" rel="noreferrer">
                                この端末の分析用JSON
                            </a>
                        </p>
                    )}
                    {config.backupHash && (
                        <p>
                            <a href={driveLink(config.archive)} target="_blank" rel="noreferrer">
                                この端末の全記録バックアップ
                            </a>
                        </p>
                    )}
                    {connected && (
                        <div className="journal-actions">
                            <button disabled={busy} onClick={() => act(syncNow)}>
                                今すぐ更新
                            </button>
                            <button disabled={busy} onClick={() => act(disconnect)}>
                                この画面の接続を終了
                            </button>
                        </div>
                    )}
                    <p>
                        アプリを開いて認証が有効な間に、保存後・画面復帰時・約1分ごとに更新します。再起動後や認証期限後は再接続してください。
                    </p>
                    {config.lastSync && (
                        <p>
                            最終同期　
                            {new Date(config.lastSync).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })}{' '}
                            JST
                        </p>
                    )}
                </>
            )}
            {error ? <p role="alert">{error}</p> : state.message && <p role="status">{state.message}</p>}
        </section>
    );
}
