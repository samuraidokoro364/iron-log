import { linkedSource } from './sleepFile';
import { analysis, inputs, type Kind } from '../analysis/model.mjs';
import { exportDataAsJSON, importJournal } from '../db';
import { authorize, drive, folderType, privateFile, writeMedia } from './drive';

export interface Options {
    backup: boolean;
    readSleep: boolean;
    readMeals?: boolean;
    share: Kind[];
}
interface Device extends Options {
    id: string;
    owner: string;
    clientId: string;
    folder: string;
    report: string;
    csv: string;
    archive: string;
    probe: string;
    sleepVersion?: string;
    sleepCheckedAt?: string;
    sleepRows?: number;
    sleepError?: string;
    mealFile?: string;
    mealVersion?: string;
    backupHash?: string;
    reportHash?: string;
    lastSync?: string;
}
const key = 'iron-log.device-drive.v1';
const lock = 'iron-log-device-sync';
let session: { token: string; expires: number; owner: string } | undefined;
let message = '';
function status(text: string) {
    message = text;
    window.dispatchEvent(new Event('iron-drive-status'));
}
export function device(): Device | undefined {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : undefined;
}
export function syncState() {
    const config = device();
    return { config, connected: !!session && session.expires > Date.now(), message };
}
function persist(config: Device) {
    localStorage.setItem(key, JSON.stringify(config));
}
function locked<T>(fn: () => Promise<T>) {
    if (!navigator.locks) throw Error('このブラウザは端末同期に対応していません。');
    return navigator.locks.request(lock, fn);
}
function access(config: Device) {
    if (!session || session.owner !== config.owner || session.expires <= Date.now() + 5000)
        throw Error('Google Drive に再接続してください。');
    return session.token;
}
export async function connect(clientId: string) {
    const grant = await authorize(clientId);
    const about = await (await drive(grant.token, '/drive/v3/about?fields=user(permissionId)')).json();
    const owner = about.user?.permissionId;
    if (!owner) throw Error('Googleアカウントを確認できません。');
    await locked(async () => {
        let cfg = device();
        if (cfg && (cfg.owner !== owner || cfg.clientId !== clientId)) {
            throw Error(
                '別のアカウントまたはクライアントです。この端末で最初に接続したものを選んでください。',
            );
        }
        if (!cfg) {
            const { ids } = await (
                await drive(grant.token, '/drive/v3/files/generateIds?count=5&space=drive')
            ).json();
            if (
                !Array.isArray(ids) ||
                ids.length !== 5 ||
                !ids.every((x) => typeof x === 'string' && /^[\w-]+$/.test(x)) ||
                new Set(ids).size !== 5
            )
                throw Error('保存先IDを取得できません。');
            const [folder, report, csv, archive, probe] = ids;
            cfg = {
                id: crypto.randomUUID(),
                owner,
                clientId,
                folder,
                report,
                csv,
                archive,
                probe,
                backup: false,
                readSleep: false,
                share: [],
            };
            // Persist reserved IDs before creating anything. Retries address the same files.
            persist(cfg);
        }
        session = { ...grant, owner };
        await ensureFolder(cfg);
        const test = await file(cfg, cfg.probe, 'connection-test.json', 'application/json');
        await writeMedia(
            access(cfg),
            test.id,
            JSON.stringify({ format: 'iron-log.probe.v1', device: cfg.id, check: cfg.probe.slice(-10) }),
            'application/json',
        );
        await file(cfg, cfg.csv, 'sleep.csv', 'text/csv');
        status('端末専用の非公開フォルダーを確認しました。');
    });
    await syncNow();
}
export function disconnect() {
    return locked(async () => {
        session = undefined;
        status('この画面のGoogle接続を終了しました。');
    });
}
function file(c: Device, id: string, name: string, mime: string, parent = c.folder) {
    return privateFile(access(c), c.owner, c.id, id, name, mime, parent);
}
function ensureFolder(c: Device) {
    return privateFile(access(c), c.owner, c.id, c.folder, 'IRON LOG ' + c.id, folderType);
}
async function digest(text: string) {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}
async function refreshSleep(c: Device) {
    const meta = await file(c, c.csv, 'sleep.csv', 'text/csv');
    if (c.sleepVersion === meta.version && c.sleepRows !== undefined) return;
    const csv = await (
        await drive(access(c), '/drive/v3/files/' + encodeURIComponent(c.csv) + '?alt=media')
    ).text();
    let rows = 0;
    if (csv.trim()) {
        // Header-only CSVs and empty files leave existing nights intact.
        const parsed = inputs(csv, 'csv', true);
        if (parsed.sleep?.length) {
            await importJournal(parsed);
            rows = parsed.sleep.length;
            window.dispatchEvent(new Event('iron-sleep-updated'));
        }
    }
    c.sleepVersion = meta.version;
    c.sleepRows = rows;
}
async function refreshMeals(c: Device) {
    if (!c.mealFile) {
        const { ids } = await (await drive(access(c), '/drive/v3/files/generateIds?count=1&space=drive')).json();
        if (!Array.isArray(ids) || ids.length !== 1 || typeof ids[0] !== 'string' || !/^[\w-]+$/.test(ids[0]))
            throw Error('食事ファイルのIDを取得できません。');
        c.mealFile = ids[0] as string;
        persist(c);
    }
    const meta = await file(c, c.mealFile, 'meals.json', 'application/json');
    if (c.mealVersion === meta.version) return;
    const body = await (await drive(access(c), '/drive/v3/files/' + encodeURIComponent(c.mealFile) + '?alt=media')).text();
    if (body.trim()) {
        const data = JSON.parse(body);
        // Only meals are allowed through this channel, even if other fields are present.
        const {meals} = inputs(JSON.stringify({ schema: data.schema, version: data.version,
            timeZone: data.timeZone, meals: data.meals }), 'json');
        await importJournal({meals});
        window.dispatchEvent(new Event('iron-meals-updated'));
    }
    c.mealVersion = meta.version;
}
async function upload(c: Device, which: 'report' | 'archive', data: string) {
    const hashKey = which === 'report' ? 'reportHash' : 'backupHash';
    const hash = await digest(data);
    if (c[hashKey] === hash) return;
    if (which === 'report') await file(c, c.report, 'analysis.json', 'application/json');
    else
        await privateFile(
            access(c),
            c.owner,
            c.id,
            c.archive,
            'IRON LOG ' + c.id + ' backup.json',
            'application/json',
        );
    await writeMedia(access(c), c[which], data, 'application/json');
    c[hashKey] = hash;
}
async function run(c: Device) {
    access(c);
    if (!c.backup && !c.readSleep && !c.readMeals && !c.share.length && !c.reportHash) return;
    try {
        await ensureFolder(c);
    } catch (err) {
        if (c.readSleep) {
            c.sleepError = (err as Error).message;
            c.sleepCheckedAt = new Date().toISOString();
            persist(c);
            status(c.sleepError);
        }
        throw err;
    }
    const failures: string[] = [];
    if (c.readSleep) {
        c.sleepCheckedAt = new Date().toISOString();
        try {
            await refreshSleep(c);
            delete c.sleepError;
        } catch (err) {
            c.sleepError = (err as Error).message;
            failures.push('睡眠CSV：' + c.sleepError);
        }
    }
    if (c.readMeals) {
        try { await refreshMeals(c); } catch (err) { failures.push('食事JSON：' + (err as Error).message); }
    }
    const raw = await exportDataAsJSON();
    if (c.backup) {
        try {
            await upload(c, 'archive', raw);
        } catch (err) {
            failures.push('バックアップ：' + (err as Error).message);
        }
    }
    if (c.share.length || c.reportHash) {
        const data = JSON.parse(raw);
        try {
            await upload(c, 'report', JSON.stringify(analysis(data, data.workouts, c.share)));
        } catch (err) {
            failures.push('分析用：' + (err as Error).message);
        }
    }
    if (!failures.length) c.lastSync = new Date().toISOString();
    persist(c);
    if (failures.length) {
        status(failures.join(' ／ '));
        throw Error(message);
    }
    status('同期しました。');
}
export async function configure(options: Options, previous: Options) {
    await locked(async () => {
        const c = device();
        if (!c) throw Error('先にGoogle Driveに接続してください。');
        access(c);
        if (c.backup !== previous.backup || c.readSleep !== previous.readSleep || !!c.readMeals !== !!previous.readMeals ||
            JSON.stringify(c.share) !== JSON.stringify(previous.share))
            throw Error('別のタブで同期設定が変わりました。現在の選択を確認してください。');
        if (options.readSleep && (await linkedSource()))
            throw Error('睡眠タブで端末上のCSV参照を解除してから設定してください。');
        Object.assign(c, options);
        persist(c);
        await run(c);
    });
    status('同期設定を保存しました。');
}
let pending: Promise<void> | undefined;
export function syncNow() {
    if (!pending)
        pending = locked(async () => {
            const c = device();
            if (c) await run(c);
        })
            .catch((err) => {
                status((err as Error).message);
                throw err;
            })
            .finally(() => {
                pending = undefined;
            });
    return pending;
}
export function startDeviceSync() {
    let timer: ReturnType<typeof setTimeout>;
    function tick() {
        if (!session || document.visibilityState !== 'visible') return;
        void syncNow().catch(() => {});
    }
    function saved() {
        clearTimeout(timer);
        timer = setTimeout(tick, 1200);
    }
    function unauthorized() {
        session = undefined;
        status('Google認証の期限が切れました。再接続してください。');
    }
    window.addEventListener('iron-drive-unauthorized', unauthorized);
    const interval = setInterval(tick, 60000);
    window.addEventListener('iron-record-saved', saved);
    window.addEventListener('online', tick);
    window.addEventListener('focus', tick);
    document.addEventListener('visibilitychange', tick);
    return () => {
        window.removeEventListener('iron-drive-unauthorized', unauthorized);
        clearInterval(interval);
        clearTimeout(timer);
        window.removeEventListener('iron-record-saved', saved);
        window.removeEventListener('online', tick);
        window.removeEventListener('focus', tick);
        document.removeEventListener('visibilitychange', tick);
    };
}
