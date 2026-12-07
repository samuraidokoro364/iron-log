import { openDB, type DBSchema } from 'idb';
import { inputs } from '../analysis/model.mjs';
import { importJournal } from '../db';

type CsvHandle = FileSystemFileHandle & {
    queryPermission(): Promise<PermissionState>;
    requestPermission(): Promise<PermissionState>;
};
type Source = { file: CsvHandle; hash?: string; updated?: string };
interface Sources extends DBSchema {
    files: { key: string; value: Source };
}
declare global {
    interface Window {
        showOpenFilePicker?: (options: object) => Promise<CsvHandle[]>;
    }
}
let open: ReturnType<typeof openDB<Sources>> | undefined;
const database = () =>
    (open ??= openDB<Sources>('iron-log-device-sources', 1, {
        upgrade(db) {
            db.createObjectStore('files');
        },
    }));
export const supported = () => !!window.showOpenFilePicker && !!navigator.locks;
export async function linkedSource() {
    return (await database()).get('files', 'sleep');
}
let issue = '';
export const fileIssue = () => issue;
function notify(message: string) {
    issue = message;
    window.dispatchEvent(new Event('iron-file-status'));
}
async function ingest(source: Source) {
    if ((await source.file.queryPermission()) !== 'granted')
        throw Error('CSVの読み取りを再許可してください。');
    const f = await source.file.getFile();
    const bytes = await f.arrayBuffer();
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
        b.toString(16).padStart(2, '0'),
    ).join('');
    if (source.hash !== hash) {
        const csv = new TextDecoder().decode(bytes);
        const records = inputs(csv, 'csv', true);
        if (records.sleep?.length) await importJournal(records);
        await (
            await database()
        ).put('files', { ...source, hash, updated: new Date().toISOString() }, 'sleep');
        window.dispatchEvent(new Event('iron-sleep-updated'));
    }
    notify('');
}
export async function selectSleepFile(cloudReading: () => boolean) {
    const [file] = await window.showOpenFilePicker!({
        multiple: false,
        types: [{ description: '睡眠CSV', accept: { 'text/csv': ['.csv'] } }],
    });
    await navigator.locks.request('iron-log-device-sync', async () => {
        if (cloudReading())
            throw Error('設定・同期でDriveの睡眠CSV読み取りをオフにしてから選んでください。');
        await ingest({ file });
    });
}
export async function clearSleepFile() {
    await navigator.locks.request('iron-log-device-sync', async () => {
        await (await database()).delete('files', 'sleep');
        notify('');
    });
}
export async function retryFile(source: Source) {
    if ((await source.file.requestPermission()) !== 'granted')
        throw Error('ファイルの読み取り許可が必要です。');
    await refreshFile();
}
export async function refreshFile() {
    if (!supported()) return;
    await navigator.locks.request('iron-log-device-sync', async () => {
        const source = await linkedSource();
        if (source) await ingest(source);
    });
}
export function watchSleepFile() {
    if (!supported()) return;
    function tick() {
        if (document.visibilityState === 'visible')
            void refreshFile().catch((e) =>
                notify(
                    e?.name === 'NotFoundError'
                        ? 'CSVの場所が変わりました。ファイルを選び直してください。'
                        : e.message,
                ),
            );
    }
    tick();
    const timer = setInterval(tick, 60000);
    window.addEventListener('focus', tick);
    document.addEventListener('visibilitychange', tick);
    return () => {
        clearInterval(timer);
        window.removeEventListener('focus', tick);
        document.removeEventListener('visibilitychange', tick);
    };
}
