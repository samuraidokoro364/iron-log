import { useEffect, useState } from 'react';
import {
    linkedSource,
    supported,
    selectSleepFile,
    retryFile,
    clearSleepFile,
    fileIssue,
} from '../sync/sleepFile';
import { device } from '../sync/device';

export default function SleepSource() {
    const [source, setSource] = useState<Awaited<ReturnType<typeof linkedSource>>>(),
        [message, setMessage] = useState('');
    useEffect(() => {
        if (!supported()) return;
        const refresh = () => {
            void linkedSource()
                .then(setSource)
                .catch((e) => setMessage(e.message));
            setMessage(fileIssue());
        };
        refresh();
        window.addEventListener('iron-file-status', refresh);
        return () => window.removeEventListener('iron-file-status', refresh);
    }, []);
    if (!supported()) return null;
    async function act(fn: () => Promise<void>) {
        try {
            await fn();
            setMessage('');
        } catch (e) {
            if ((e as Error).name !== 'AbortError') setMessage((e as Error).message);
        }
    }
    return (
        <details className="form-section">
            <summary>更新されるCSVを参照</summary>
            <p>
                Museの睡眠CSVがこの端末の非公開同期フォルダーにある場合は、そのファイルを選んでください。画面を開いている間は更新を確認します。
            </p>
            {source && <p>参照中　{source.file.name}</p>}
            <button onClick={() => act(() => selectSleepFile(() => !!device()?.readSleep))}>
                参照するCSVを選ぶ
            </button>
            {source && (
                <div className="journal-actions">
                    <button onClick={() => act(() => retryFile(source))}>読み取りを許可して更新</button>
                    <button onClick={() => act(clearSleepFile)}>参照を解除</button>
                </div>
            )}
            {message && <p role="alert">{message}</p>}
        </details>
    );
}
