import { loadConfig, saveConfig, isConfigured } from './config.js';
import * as drive from './drive.js';
import { decode, encode, formatLabel, UnencodableError } from './textcodec.js';
import { FILE_TYPES, ALL_MIME_TYPES, typeFor } from './editors.js';

const VERSION = '0.1.0';
const $ = (s) => document.querySelector(s);

// ---------- 共通UI ----------
function show(id) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('on', s.id === 's-' + id));
}
let toastT;
function toast(msg, ms = 2200) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms);
}
let busyN = 0;
async function busy(p) {
  busyN++; $('#busy').classList.add('on');
  try { return await p; } finally { if (--busyN === 0) $('#busy').classList.remove('on'); }
}
// buttons: [{ label, value, primary, danger }]。キャンセル(背景タップ)は null
function dialog({ title, msg = '', input = null, buttons }) {
  return new Promise((res) => {
    const m = $('#modal'), inp = $('#m-input');
    $('#m-title').textContent = title;
    $('#m-msg').textContent = msg; $('#m-msg').style.display = msg ? '' : 'none';
    inp.style.display = input === null ? 'none' : ''; inp.value = input ?? '';
    const box = $('#m-btns'); box.innerHTML = '';
    const done = (v) => { m.classList.remove('on'); m.onclick = null; res(v); };
    for (const b of buttons) {
      const el = document.createElement('button');
      el.className = 'btn' + (b.primary ? ' primary' : '') + (b.danger ? ' danger' : '');
      el.textContent = b.label;
      el.onclick = (e) => { e.stopPropagation(); done(input === null ? b.value : (b.value === null ? null : { value: b.value, text: inp.value })); };
      box.appendChild(el);
    }
    m.onclick = (e) => { if (e.target === m) done(null); };
    m.classList.add('on');
    if (input !== null) setTimeout(() => { inp.focus(); inp.select(); }, 50);
  });
}
function errMsg(e) {
  if (e instanceof TypeError) return '通信できませんでした(オフライン?)';
  return e.message || String(e);
}
const fmtTime = (iso) => {
  const d = new Date(iso), z = (n) => String(n).padStart(2, '0');
  const today = new Date().toDateString() === d.toDateString();
  return today ? `${z(d.getHours())}:${z(d.getMinutes())}` : `${d.getFullYear()}/${z(d.getMonth() + 1)}/${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}`;
};
const stamp = () => { const d = new Date(), z = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}`; };
const fmtSize = (n) => n == null ? '' : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`;

// ---------- 設定(表示) ----------
const PREF_KEY = 'dt.prefs';
const prefs = Object.assign({ fontSize: 16, mono: false, wrap: true }, JSON.parse(localStorage.getItem(PREF_KEY) || '{}'));
const savePrefs = () => { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); cur?.editor.applyPrefs?.(prefs); };

// ---------- 下書き(端末内) ----------
// 入力するたびに端末へ保存しておき、保存前にアプリが閉じても消えないようにする
const draftKey = (id) => 'dt.draft.' + id;
function getDraft(id) { try { return JSON.parse(localStorage.getItem(draftKey(id)) || 'null'); } catch { return null; } }
function putDraft(id, d) {
  try { localStorage.setItem(draftKey(id), JSON.stringify(d)); }
  catch { toast('端末の空き容量が足りず、下書きを保存できません', 4000); }
}
const dropDraft = (id) => localStorage.removeItem(draftKey(id));
function allDrafts() {
  const out = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k.startsWith('dt.draft.')) out[k.slice(9)] = getDraft(k.slice(9));
  }
  return out;
}

// ---------- ログイン ----------
// API 呼び出しの前に呼ぶ。トークン切れならその場でログイン(タップ直後に呼ぶこと)
async function ensureAuth() {
  if (!drive.hasValidToken()) await drive.signIn();
}
// 処理中にログイン切れになったら、もう一度タップしてもらう
async function guarded(fn) {
  try {
    await ensureAuth();
    return await busy(fn());
  } catch (e) {
    if (e instanceof drive.AuthError) {
      const ok = await dialog({ title: 'ログインが必要です', msg: errMsg(e), buttons: [{ label: 'ログインして続ける', value: 1, primary: true }, { label: 'やめる', value: 0 }] });
      if (ok) {
        try { await drive.signIn(); return await busy(fn()); } catch (e2) { toast(errMsg(e2), 4000); }
      }
    } else if (!(e instanceof Cancelled)) {
      toast(errMsg(e), 4000);
      console.error(e);
    }
  }
}
class Cancelled extends Error {}

// ---------- ホーム ----------
let fileCache = [];
async function refreshList() {
  try {
    fileCache = await drive.listFiles(ALL_MIME_TYPES);
    localStorage.setItem('dt.list', JSON.stringify(fileCache));
  } catch (e) {
    try { fileCache = JSON.parse(localStorage.getItem('dt.list') || '[]'); } catch {}
    throw e;
  } finally { renderList(); }
}
function renderList() {
  const ul = $('#file-list'), drafts = allDrafts();
  ul.innerHTML = '';
  const files = fileCache.filter((f) => typeFor(f));
  // 一覧に無いが下書きだけ残っているもの(別のアカウント等)も出す
  for (const [id, d] of Object.entries(drafts)) {
    if (d && !files.some((f) => f.id === id)) files.unshift({ id, name: d.name || id, modifiedTime: new Date(d.at).toISOString() });
  }
  $('#list-count').textContent = files.length ? files.length + '件' : '';
  if (!files.length) {
    ul.innerHTML = '<li class="empty" style="display:block">まだありません。<br>「Drive から開く」で .txt を選ぶと、次からここに出ます。</li>';
    return;
  }
  for (const f of files) {
    const li = document.createElement('li');
    const d = drafts[f.id];
    li.innerHTML = `<div class="nm"><b></b><small></small></div>${d ? '<span class="dot">● 未保存</span>' : ''}`;
    li.querySelector('b').textContent = f.name;
    li.querySelector('small').textContent = [fmtTime(f.modifiedTime), fmtSize(f.size && +f.size)].filter(Boolean).join(' · ');
    li.onclick = () => openFile(f.id);
    ul.appendChild(li);
  }
}

$('#home-refresh').onclick = () => guarded(refreshList);
$('#pick-btn').onclick = () => guarded(async () => {
  const picked = await drive.pick({ mode: 'file', mimeTypes: ALL_MIME_TYPES });
  if (picked[0]) await openFileInner(picked[0].id);
});
$('#new-btn').onclick = async () => {
  const r = await dialog({
    title: '新規作成', msg: 'ファイル名(拡張子なしなら .txt)', input: '',
    buttons: [{ label: 'マイドライブに作成', value: 'root', primary: true }, { label: 'フォルダを選んで作成', value: 'pick' }, { label: 'キャンセル', value: null }],
  });
  if (!r || !r.text.trim()) return;
  let name = r.text.trim();
  const type = typeFor({ name, mimeType: '' }) || FILE_TYPES[0];
  if (!typeFor({ name, mimeType: '' })) name += '.' + type.ext[0];
  guarded(async () => {
    let parent;
    if (r.value === 'pick') {
      const p = await drive.pick({ mode: 'folder' });
      if (!p[0]) throw new Cancelled();
      parent = p[0].id;
    }
    const meta = await drive.createFile(name, type.defaultMime, new Uint8Array(0), parent);
    fileCache.unshift(meta);
    await openFileInner(meta.id);
  });
};

// ---------- 編集 ----------
let cur = null; // { meta, type, format, baseMd5, savedText, editor, dirty }

function openFile(id) { return guarded(() => openFileInner(id)); }

async function openFileInner(id) {
  const meta = await drive.getMeta(id);
  const type = typeFor(meta);
  if (!type) throw new Error(`このファイル形式(${meta.mimeType})にはまだ対応していません`);
  if (meta.size && +meta.size > 5 * 1048576) {
    const ok = await dialog({ title: '大きいファイルです', msg: `${fmtSize(+meta.size)} あります。スマホでは重くなる可能性があります。`, buttons: [{ label: '開く', value: 1, primary: true }, { label: 'やめる', value: 0 }] });
    if (!ok) throw new Cancelled();
  }
  const bytes = await drive.download(id);
  const { text, format } = decode(bytes);
  let startText = text;

  const draft = getDraft(id);
  if (draft && draft.text !== text) {
    const changed = draft.baseMd5 && draft.baseMd5 !== meta.md5Checksum;
    const v = await dialog({
      title: '未保存の編集があります',
      msg: `${fmtTime(draft.at)} に編集した内容が端末に残っています。` + (changed ? '\n※その後 Drive 側の内容も変わっています。下書きで保存すると Drive 側の変更は上書きされます。' : ''),
      buttons: [{ label: '下書きの続きから', value: 'draft', primary: true }, { label: 'Drive の内容で開く(下書きを捨てる)', value: 'drive', danger: true }],
    });
    if (v === 'draft') startText = draft.text;
    else if (v === 'drive') dropDraft(id);
    else throw new Cancelled();
  } else if (draft) dropDraft(id);

  closeEditor();
  const wrap = $('#ed-wrap');
  cur = { meta, type, format, baseMd5: meta.md5Checksum, savedText: text, dirty: false };
  cur.editor = type.mount(wrap, startText, { onChange, prefs });
  $('#ed-title').textContent = meta.name;
  renderTools();
  setDirty(startText !== text);
  if (meta.capabilities && meta.capabilities.canEdit === false) toast('このファイルは閲覧のみです(保存できません)', 4000);
  if (history.state?.screen !== 'edit') history.pushState({ screen: 'edit' }, '');
  show('edit');
  remember(meta);
}

function remember(meta) {
  const i = fileCache.findIndex((f) => f.id === meta.id);
  if (i >= 0) fileCache.splice(i, 1);
  fileCache.unshift({ id: meta.id, name: meta.name, mimeType: meta.mimeType, modifiedTime: meta.modifiedTime, size: meta.size });
  localStorage.setItem('dt.list', JSON.stringify(fileCache));
}

let draftT;
function onChange() {
  if (!cur) return;
  setDirty(cur.editor.getText() !== cur.savedText);
  clearTimeout(draftT);
  draftT = setTimeout(saveDraftNow, 400);
}
function saveDraftNow() {
  if (!cur) return;
  clearTimeout(draftT);
  const text = cur.editor.getText();
  if (text === cur.savedText) dropDraft(cur.meta.id);
  else putDraft(cur.meta.id, { text, baseMd5: cur.baseMd5, name: cur.meta.name, at: Date.now() });
}
function setDirty(d) {
  cur.dirty = d;
  const canEdit = cur.meta.capabilities?.canEdit !== false;
  $('#ed-save').disabled = !d || !canEdit;
  const st = $('#ed-status');
  st.textContent = d ? '● 未保存' : '保存済み';
  st.classList.toggle('dirty', d);
}
function renderTools() {
  const bar = $('#tools'); bar.innerHTML = '';
  const add = (label, title, run) => {
    const b = document.createElement('button'); b.className = 'ib'; b.textContent = label; b.title = title;
    b.addEventListener('pointerdown', (e) => e.preventDefault()); // キーボードを閉じない
    b.onclick = run; bar.appendChild(b);
  };
  add('🔍', '検索', () => { $('#findbar').classList.add('on'); $('#find-q').focus(); });
  for (const t of cur.editor.toolbar || []) add(t.label, t.title, t.run);
  const info = document.createElement('span'); info.id = 'ed-info'; info.textContent = formatLabel(cur.format);
  bar.appendChild(info);
}
function closeEditor() {
  if (!cur) return;
  saveDraftNow();
  cur.editor.destroy();
  cur = null;
  $('#findbar').classList.remove('on');
}

async function save() {
  if (!cur || !cur.dirty) return;
  const c = cur, text = c.editor.getText();
  let bytes;
  try { bytes = encode(text, c.format); }
  catch (e) {
    if (!(e instanceof UnencodableError)) throw e;
    const ok = await dialog({ title: 'Shift_JIS で保存できない文字があります', msg: `${e.chars.join(' ')}\n\nUTF-8 に変えて保存しますか?`, buttons: [{ label: 'UTF-8 で保存', value: 1, primary: true }, { label: 'キャンセル', value: 0 }] });
    if (!ok) throw new Cancelled();
    c.format = { ...c.format, encoding: 'utf-8', bom: false };
    bytes = encode(text, c.format);
    renderTools();
  }
  // 開いてから Drive 側で変わっていないか確認(他の端末・PCでの編集を消さないため)
  const now = await drive.getMeta(c.meta.id, 'md5Checksum,modifiedTime');
  if (now.md5Checksum !== c.baseMd5) {
    const v = await dialog({
      title: 'Drive 側が変更されています',
      msg: `開いた後に別の場所で更新されています(${fmtTime(now.modifiedTime)})。`,
      buttons: [
        { label: '別名で保存(両方残す)', value: 'copy', primary: true },
        { label: '上書きする(向こうの変更は版の履歴に残る)', value: 'over', danger: true },
        { label: 'キャンセル', value: null },
      ],
    });
    if (!v) throw new Cancelled();
    if (v === 'copy') {
      const base = c.meta.name.replace(/(\.[^.]+)?$/, '');
      const ext = (c.meta.name.match(/\.[^.]+$/) || [''])[0];
      const meta = await drive.createFile(`${base} (競合 ${stamp()})${ext}`, c.meta.mimeType, bytes, c.meta.parents?.[0]);
      dropDraft(c.meta.id);
      toast('別名で保存しました: ' + meta.name, 3500);
      c.savedText = text;
      await openFileInner(meta.id);
      return;
    }
  }
  const meta = await drive.updateContent(c.meta.id, bytes, c.meta.mimeType || c.type.defaultMime);
  if (cur !== c) return;
  c.meta = { ...c.meta, ...meta };
  c.baseMd5 = meta.md5Checksum;
  c.savedText = text;
  remember(c.meta);
  // 保存中に追記されていたら未保存のまま残す
  setDirty(c.editor.getText() !== text);
  saveDraftNow();
  toast('保存しました');
}

$('#ed-save').onclick = () => guarded(save);
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 's' && cur) { e.preventDefault(); guarded(save); }
});

$('#ed-title').onclick = async () => {
  if (!cur || cur.meta.capabilities?.canRename === false) return;
  const r = await dialog({ title: '名前を変更', input: cur.meta.name, buttons: [{ label: '変更', value: 1, primary: true }, { label: 'キャンセル', value: null }] });
  const name = r?.text.trim();
  if (!name || name === cur.meta.name) return;
  guarded(async () => {
    const meta = await drive.rename(cur.meta.id, name);
    cur.meta = { ...cur.meta, ...meta };
    $('#ed-title').textContent = meta.name;
    remember(cur.meta);
  });
};

async function leaveEditor() {
  if (cur?.dirty) {
    const v = await dialog({
      title: '保存していません',
      msg: '保存せずに戻っても、編集内容は端末に下書きとして残ります。',
      buttons: [{ label: '保存して戻る', value: 'save', primary: true }, { label: '保存せずに戻る', value: 'leave' }, { label: '編集を続ける', value: null }],
    });
    if (!v) return false;
    if (v === 'save') {
      await guarded(save);
      if (cur?.dirty) return false;
    }
  }
  closeEditor();
  renderList();
  show('home');
  return true;
}
$('#ed-back').onclick = () => history.back();
window.addEventListener('popstate', async () => {
  if (!$('#s-edit').classList.contains('on')) return;
  history.pushState({ screen: 'edit' }, ''); // いったん戻して、確認の結果で動かす
  if (await leaveEditor()) history.replaceState(null, '');
});
window.addEventListener('beforeunload', (e) => {
  if (cur) saveDraftNow();
  if (cur?.dirty) { e.preventDefault(); e.returnValue = ''; }
});
document.addEventListener('visibilitychange', () => { if (document.hidden) saveDraftNow(); });

// 検索
const doFind = (back) => { if (!cur?.editor.find?.($('#find-q').value, back)) toast('見つかりません', 1200); };
$('#find-next').onclick = () => doFind(false);
$('#find-prev').onclick = () => doFind(true);
$('#find-q').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doFind(e.shiftKey); } });
$('#find-close').onclick = () => $('#findbar').classList.remove('on');

// ---------- 設定画面 ----------
let backTo = 'home';
document.querySelectorAll('[data-go=settings]').forEach((b) => b.onclick = () => openSettings());
function openSettings() {
  backTo = $('#s-login').classList.contains('on') ? 'login' : 'home';
  const c = loadConfig();
  $('#cfg-client').value = c.clientId; $('#cfg-key').value = c.apiKey; $('#cfg-proj').value = c.projectNumber;
  $('#origin').textContent = location.origin;
  $('#setup-note').style.display = '';
  $('#pf-size').value = prefs.fontSize; $('#pf-mono').checked = prefs.mono; $('#pf-wrap').checked = prefs.wrap;
  $('#ver').textContent = 'v' + VERSION;
  $('#set-back').style.visibility = isConfigured() ? '' : 'hidden';
  show('settings');
}
$('#set-back').onclick = () => show(backTo);
$('#cfg-save').onclick = () => {
  saveConfig({ clientId: $('#cfg-client').value.trim(), apiKey: $('#cfg-key').value.trim(), projectNumber: $('#cfg-proj').value.trim() });
  location.reload();
};
$('#pf-size').onchange = (e) => { prefs.fontSize = Math.min(28, Math.max(12, +e.target.value || 16)); savePrefs(); };
$('#pf-mono').onchange = (e) => { prefs.mono = e.target.checked; savePrefs(); };
$('#pf-wrap').onchange = (e) => { prefs.wrap = e.target.checked; savePrefs(); };
$('#logout-btn').onclick = async () => {
  const ok = await dialog({ title: 'ログアウトしますか?', msg: '端末内の未保存の下書きは残ります。', buttons: [{ label: 'ログアウト', value: 1, danger: true }, { label: 'キャンセル', value: 0 }] });
  if (!ok) return;
  drive.signOut();
  show('login');
};

// ---------- 起動 ----------
// Drive の「アプリで開く」から来た場合(後で設定すれば有効になる): ?state={"ids":[...],"action":"open"}
function launchFileId() {
  const p = new URLSearchParams(location.search);
  if (p.get('id')) return p.get('id');
  try { const s = JSON.parse(p.get('state') || 'null'); if (s?.action === 'open' && s.ids?.[0]) return s.ids[0]; } catch {}
  return null;
}
let pendingOpen = launchFileId();

async function afterLogin() {
  history.replaceState(null, '', location.pathname);
  show('home');
  try { fileCache = JSON.parse(localStorage.getItem('dt.list') || '[]'); } catch {}
  renderList();
  if (pendingOpen) { const id = pendingOpen; pendingOpen = null; await openFile(id); }
  busy(refreshList()).catch((e) => toast(errMsg(e), 3000));
}

$('#login-btn').onclick = async () => {
  try { await drive.signIn(); await afterLogin(); }
  catch (e) { toast(errMsg(e), 4000); }
};

async function boot() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  if (!isConfigured()) { openSettings(); return; }
  try { await drive.initAuth(); }
  catch (e) { show('login'); toast('Google に接続できません(オフライン?)', 4000); return; }
  if (drive.hasValidToken()) afterLogin();
  else show('login');
}
boot();
