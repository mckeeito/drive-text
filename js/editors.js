// ファイル種別ごとのエディタ登録表。
// 新しい種別(.md のプレビュー、.csv の表編集など)は、ここに1件足すだけで
// 一覧・Picker・新規作成・保存の流れにそのまま乗る。
//
// エディタの約束事:
//   mount(container, text, { onChange, prefs }) → { getText(), focus(), destroy(), toolbar? }
//   toolbar: 編集画面の下部バーに出すボタンの配列 [{ label, title, run }](任意)

function plainTextEditor(container, text, { onChange, prefs }) {
  const ta = document.createElement('textarea');
  ta.className = 'ed-plain';
  ta.value = text;
  ta.spellcheck = false;
  ta.autocapitalize = 'off';
  ta.setAttribute('autocomplete', 'off');
  ta.setAttribute('autocorrect', 'off');
  applyPrefs(ta, prefs);
  ta.addEventListener('input', onChange);
  container.appendChild(ta);

  // カーソル位置に文字を入れる(Undo 履歴に残る方法を優先)
  const insert = (s) => {
    ta.focus();
    if (!document.execCommand('insertText', false, s)) ta.setRangeText(s, ta.selectionStart, ta.selectionEnd, 'end');
    onChange();
  };
  const indent = (dir) => {
    const v = ta.value, s = ta.selectionStart, e = ta.selectionEnd;
    const ls = v.lastIndexOf('\n', s - 1) + 1;
    const lines = v.slice(ls, e).split('\n');
    const out = lines.map((l) => dir > 0 ? '\t' + l : l.replace(/^(\t| {1,4})/, '')).join('\n');
    ta.focus();
    ta.setSelectionRange(ls, e);
    if (!document.execCommand('insertText', false, out)) ta.setRangeText(out, ls, e, 'end');
    ta.setSelectionRange(ls, ls + out.length);
    onChange();
  };
  const jump = (toEnd) => { ta.focus(); const p = toEnd ? ta.value.length : 0; ta.setSelectionRange(p, p); ta.scrollTop = toEnd ? ta.scrollHeight : 0; };

  return {
    getText: () => ta.value,
    focus: () => ta.focus({ preventScroll: true }),
    destroy: () => ta.remove(),
    applyPrefs: (p) => applyPrefs(ta, p),
    find: (q, back) => findIn(ta, q, back),
    toolbar: [
      { label: '⇤', title: '先頭へ', run: () => jump(false) },
      { label: '⇥', title: '末尾へ', run: () => jump(true) },
      { label: '→|', title: 'インデント', run: () => indent(1) },
      { label: '|←', title: 'インデント解除', run: () => indent(-1) },
      { label: '日時', title: '日時を挿入', run: () => insert(nowStamp()) },
    ],
  };
}

function applyPrefs(ta, p) {
  ta.style.fontSize = p.fontSize + 'px';
  ta.classList.toggle('mono', !!p.mono);
  ta.classList.toggle('nowrap', !p.wrap);
}

function findIn(ta, q, back) {
  if (!q) return false;
  const v = ta.value.toLowerCase(), s = q.toLowerCase();
  let i = back ? v.lastIndexOf(s, ta.selectionStart - 1) : v.indexOf(s, ta.selectionEnd);
  if (i < 0) i = back ? v.lastIndexOf(s) : v.indexOf(s); // 折り返し
  if (i < 0) return false;
  ta.focus();
  ta.setSelectionRange(i, i + q.length);
  // 選択位置までスクロール(textarea はおおよその行位置で合わせる)
  const line = ta.value.slice(0, i).split('\n').length - 1;
  const lh = parseFloat(getComputedStyle(ta).lineHeight) || 20;
  ta.scrollTop = Math.max(0, line * lh - ta.clientHeight / 3);
  return true;
}

function nowStamp() {
  const d = new Date(), z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}`;
}

export const FILE_TYPES = [
  {
    id: 'txt',
    label: 'テキスト',
    ext: ['txt'],
    mimeTypes: ['text/plain'],
    defaultMime: 'text/plain',
    mount: plainTextEditor,
  },
  // 例: 後から足すとき
  // { id: 'md', label: 'Markdown', ext: ['md'], mimeTypes: ['text/markdown', 'text/x-markdown'],
  //   defaultMime: 'text/markdown', mount: markdownEditor },
  // { id: 'csv', label: 'CSV', ext: ['csv'], mimeTypes: ['text/csv'], defaultMime: 'text/csv', mount: csvEditor },
];

export const ALL_MIME_TYPES = FILE_TYPES.flatMap((t) => t.mimeTypes);

export function typeFor(file) {
  const ext = (file.name.match(/\.([^.]+)$/) || [])[1]?.toLowerCase();
  return FILE_TYPES.find((t) => ext && t.ext.includes(ext))
    || FILE_TYPES.find((t) => t.mimeTypes.includes(file.mimeType))
    || null;
}
