// Google Identity Services keeps this short-lived drive.file grant in memory.
const scope = 'https://www.googleapis.com/auth/drive.file';
interface TokenClient {
    requestAccessToken(options: { prompt: string }): void;
}
interface GoogleIdentity {
    accounts: {
        oauth2: {
            initTokenClient(options: {
                client_id: string;
                scope: string;
                include_granted_scopes: boolean;
                callback: (reply: { access_token?: string; expires_in?: number; error?: string }) => void;
                error_callback: () => void;
            }): TokenClient;
        };
    };
}
declare global {
    interface Window {
        google?: GoogleIdentity;
    }
}
let script: Promise<void> | undefined;
export function loadIdentity() {
    if (window.google?.accounts.oauth2) return Promise.resolve();
    if (!script)
        script = new Promise<void>((resolve, reject) => {
            const el = document.createElement('script');
            el.src = 'https://accounts.google.com/gsi/client';
            el.onload = () => resolve();
            el.onerror = () => {
                el.remove();
                script = undefined;
                reject(Error('Google認証を読み込めませんでした。'));
            };
            document.head.append(el);
        });
    return script;
}
export function authorize(clientId: string): Promise<{ token: string; expires: number }> {
    return new Promise((resolve, reject) => {
        const client = window.google!.accounts.oauth2.initTokenClient({
            client_id: clientId,
            scope,
            include_granted_scopes: false,
            callback: (r) =>
                r.access_token && !r.error
                    ? resolve({ token: r.access_token, expires: Date.now() + Number(r.expires_in) * 1000 })
                    : reject(Error('Googleへの接続が許可されませんでした。')),
            error_callback: () => reject(Error('認証画面を閉じたか、開けませんでした。')),
        });
        client.requestAccessToken({ prompt: 'select_account' });
    });
}
const endpoint = 'https://www.googleapis.com';
type RequestOptions = RequestInit & { allowMissing?: boolean };
export async function drive(token: string, path: string, options: RequestOptions = {}) {
    const response = await fetch(endpoint + path, {
        ...options,
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        headers: { ...options.headers, Authorization: 'Bearer ' + token },
    });
    if (options.allowMissing && response.status === 404) return response;
    if (response.status === 401) {
        window.dispatchEvent(new Event('iron-drive-unauthorized'));
        throw Error('Google認証の期限が切れました。再接続してください。');
    }
    if (!response.ok) throw Error('Google Drive との通信に失敗しました（HTTP ' + response.status + '）。');
    return response;
}
export const folderType = 'application/vnd.google-apps.folder';
type Meta = {
    id: string;
    name: string;
    mimeType: string;
    parents?: string[];
    trashed: boolean;
    version: string;
    ownedByMe: boolean;
    appProperties?: Record<string, string>;
    permissions?: { type: string; role: string; id: string }[];
};
export async function privateFile(
    token: string,
    owner: string,
    device: string,
    id: string,
    name: string,
    mimeType: string,
    parent?: string,
): Promise<Meta> {
    const fields =
        'id,name,mimeType,parents,trashed,version,ownedByMe,permissions(id,type,role),appProperties';
    const path = '/drive/v3/files/' + encodeURIComponent(id) + '?fields=' + encodeURIComponent(fields);
    let response = await drive(token, path, { allowMissing: true });
    if (response.status === 404) {
        const metadata = JSON.stringify({
            id,
            name,
            mimeType,
            parents: [parent ?? 'root'],
            appProperties: { ironDevice: device },
        });
        if (mimeType === 'text/csv') {
            const boundary = crypto.randomUUID();
            const header =
                'id,dateJst,source,method,bedFrom,bedTo,wakeFrom,wakeTo,minutes,minMinutes,maxMinutes,evidence';
            const body = [
                '--' + boundary,
                'Content-Type: application/json; charset=UTF-8',
                '',
                metadata,
                '--' + boundary,
                'Content-Type: text/csv; charset=UTF-8',
                '',
                header,
                '--' + boundary + '--',
                '',
            ].join('\r\n');
            await drive(token, '/upload/drive/v3/files?uploadType=multipart', {
                method: 'POST',
                headers: { 'Content-Type': 'multipart/related; boundary=' + boundary },
                body,
            });
        } else {
            await drive(token, '/drive/v3/files', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: metadata,
            });
        }
        response = await drive(token, path);
    }
    const file: Meta = await response.json();
    if (
        file.trashed ||
        file.id !== id ||
        file.mimeType !== mimeType ||
        !file.ownedByMe ||
        file.appProperties?.ironDevice !== device ||
        (parent && !file.parents?.includes(parent)) ||
        file.permissions?.length !== 1 ||
        file.permissions[0].role !== 'owner' ||
        file.permissions[0].type !== 'user' ||
        file.permissions[0].id !== owner
    ) {
        throw Error('保存先の所有者・場所・非公開設定を確認できません。同期を停止しました。');
    }
    return file;
}
export async function writeMedia(token: string, id: string, content: string, mime: string) {
    await drive(token, '/upload/drive/v3/files/' + encodeURIComponent(id) + '?uploadType=media', {
        method: 'PATCH',
        headers: { 'Content-Type': mime },
        body: content,
    });
}
