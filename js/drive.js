// Google ログイン(GIS)・Picker・Drive REST をまとめた層。
// スコープは drive.file のみ:アプリが作ったファイルと、Picker で選んだファイルにしか触れない。
import { loadConfig } from './config.js';

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const TOKEN_KEY = 'dt.token';
export const FILE_FIELDS = 'id,name,mimeType,modifiedTime,size,md5Checksum,version,parents,capabilities(canEdit,canRename),webViewLink';

let tokenClient = null;
let token = null;          // { access_token, expires_at }
let pending = null;        // requestAccessToken の待ち合わせ

export class AuthError extends Error {}
export class ApiError extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}

function loadScript(src) {
  return new Promise((res, rej) => {
    if (document.querySelector(`script[src="${src}"]`)) return res();
    const s = document.createElement('script');
    s.src = src; s.async = true; s.onload = res;
    s.onerror = () => rej(new Error('読み込み失敗: ' + src));
    document.head.appendChild(s);
  });
}

export async function initAuth() {
  try { token = JSON.parse(localStorage.getItem(TOKEN_KEY) || 'null'); } catch { token = null; }
  await loadScript('https://accounts.google.com/gsi/client');
  const { clientId } = loadConfig();
  tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: clientId,
    scope: SCOPE,
    callback: (r) => {
      const p = pending; pending = null;
      if (r.error) { p?.rej(new AuthError(r.error_description || r.error)); return; }
      token = { access_token: r.access_token, expires_at: Date.now() + (r.expires_in - 60) * 1000 };
      localStorage.setItem(TOKEN_KEY, JSON.stringify(token));
      p?.res(token);
    },
    error_callback: (e) => {
      const p = pending; pending = null;
      p?.rej(new AuthError(e.type === 'popup_closed' ? 'ログインがキャンセルされました' : (e.message || e.type)));
    },
  });
}

export function hasValidToken() {
  return !!(token && token.expires_at > Date.now());
}

// ボタンのタップなど「ユーザー操作の中」で呼ぶこと(ポップアップがブロックされないように)
export function signIn(forceConsent = false) {
  if (!tokenClient) return Promise.reject(new AuthError('ログインの準備ができていません'));
  return new Promise((res, rej) => {
    pending = { res, rej };
    tokenClient.requestAccessToken({ prompt: forceConsent ? 'consent' : '' });
  });
}

export function signOut() {
  if (token) try { google.accounts.oauth2.revoke(token.access_token, () => {}); } catch {}
  token = null;
  localStorage.removeItem(TOKEN_KEY);
}

async function req(url, opts = {}) {
  if (!hasValidToken()) throw new AuthError('ログインの有効期限が切れました');
  const r = await fetch(url, {
    ...opts,
    headers: { ...(opts.headers || {}), Authorization: 'Bearer ' + token.access_token },
  });
  if (r.status === 401) {
    token = null; localStorage.removeItem(TOKEN_KEY);
    throw new AuthError('ログインの有効期限が切れました');
  }
  if (!r.ok) {
    let msg = r.status + ' ' + r.statusText;
    try { msg = (await r.json()).error.message || msg; } catch {}
    throw new ApiError(r.status, msg);
  }
  return r;
}

const qs = (o) => new URLSearchParams(o).toString();

// このアプリが触れるファイル(=過去に開いた/作ったもの)の一覧
export async function listFiles(mimeTypes) {
  const mq = mimeTypes.map((m) => `mimeType='${m}'`).join(' or ');
  const r = await req(`${API}/files?` + qs({
    q: `trashed=false and (${mq})`,
    orderBy: 'modifiedTime desc',
    pageSize: '100',
    fields: 'files(id,name,mimeType,modifiedTime,size)',
    supportsAllDrives: 'true', includeItemsFromAllDrives: 'true',
  }));
  return (await r.json()).files || [];
}

export async function getMeta(id, fields = FILE_FIELDS) {
  const r = await req(`${API}/files/${encodeURIComponent(id)}?` + qs({ fields, supportsAllDrives: 'true' }));
  return r.json();
}

export async function download(id) {
  const r = await req(`${API}/files/${encodeURIComponent(id)}?` + qs({ alt: 'media', supportsAllDrives: 'true' }));
  return new Uint8Array(await r.arrayBuffer());
}

// 同じファイルIDのまま中身を上書き(Drive の版の履歴にも残る)
export async function updateContent(id, bytes, mimeType) {
  const r = await req(`${UPLOAD}/files/${encodeURIComponent(id)}?` + qs({
    uploadType: 'media', fields: FILE_FIELDS, supportsAllDrives: 'true',
  }), { method: 'PATCH', headers: { 'Content-Type': mimeType }, body: bytes });
  return r.json();
}

export async function rename(id, name) {
  const r = await req(`${API}/files/${encodeURIComponent(id)}?` + qs({ fields: FILE_FIELDS, supportsAllDrives: 'true' }), {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }),
  });
  return r.json();
}

export async function createFile(name, mimeType, bytes, parentId) {
  const meta = { name, mimeType };
  if (parentId) meta.parents = [parentId];
  const boundary = 'dt' + Math.random().toString(36).slice(2);
  const head = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`;
  const tail = `\r\n--${boundary}--`;
  const body = new Blob([head, bytes, tail]);
  const r = await req(`${UPLOAD}/files?` + qs({ uploadType: 'multipart', fields: FILE_FIELDS, supportsAllDrives: 'true' }), {
    method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body,
  });
  return r.json();
}

// ---- Google Picker ----
let pickerReady = null;
function loadPicker() {
  if (!pickerReady) {
    pickerReady = loadScript('https://apis.google.com/js/api.js')
      .then(() => new Promise((res) => gapi.load('picker', res)));
  }
  return pickerReady;
}

// mode: 'file' | 'folder'。選んだ項目の配列(キャンセル時は空)を返す
export async function pick({ mode = 'file', mimeTypes = ['text/plain'] } = {}) {
  if (!hasValidToken()) throw new AuthError('ログインの有効期限が切れました');
  await loadPicker();
  const { apiKey, projectNumber } = loadConfig();
  const P = google.picker;
  return new Promise((res) => {
    let view;
    if (mode === 'folder') {
      view = new P.DocsView(P.ViewId.FOLDERS)
        .setIncludeFolders(true).setSelectFolderEnabled(true)
        .setMimeTypes('application/vnd.google-apps.folder');
    } else {
      view = new P.DocsView(P.ViewId.DOCS)
        .setIncludeFolders(true).setMimeTypes(mimeTypes.join(','));
    }
    view.setMode(P.DocsViewMode.LIST);
    const b = new P.PickerBuilder()
      .addView(view)
      .setOAuthToken(token.access_token)
      .setDeveloperKey(apiKey)
      .setLocale('ja')
      .setSize(window.innerWidth, window.innerHeight)
      .setTitle(mode === 'folder' ? '保存先フォルダを選択' : 'ファイルを選択')
      .setCallback((d) => {
        const a = d[P.Response.ACTION];
        if (a === P.Action.PICKED) res(d[P.Response.DOCUMENTS].map((x) => ({ id: x[P.Document.ID], name: x[P.Document.NAME] })));
        else if (a === P.Action.CANCEL) res([]);
      });
    if (projectNumber) b.setAppId(projectNumber);
    // 共有ドライブも見えるようにする
    try { b.enableFeature(P.Feature.SUPPORT_DRIVES); } catch {}
    b.build().setVisible(true);
  });
}
