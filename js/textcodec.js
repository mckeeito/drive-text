// 文字コードと改行コードを「開いたときのまま」保存し直すための処理。
// 対応: UTF-8(BOMあり/なし)・Shift_JIS。改行は LF / CRLF / CR を保持する。

const BOM = [0xef, 0xbb, 0xbf];

export function decode(bytes) {
  let encoding = 'utf-8', bom = false, text;
  if (bytes.length >= 3 && bytes[0] === BOM[0] && bytes[1] === BOM[1] && bytes[2] === BOM[2]) {
    bom = true;
    text = new TextDecoder('utf-8').decode(bytes.subarray(3));
  } else {
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      encoding = 'shift_jis';
      text = new TextDecoder('shift_jis').decode(bytes);
    }
  }
  const eol = text.includes('\r\n') ? '\r\n' : (text.includes('\r') ? '\r' : '\n');
  // エディタ内部は LF に統一
  text = text.replace(/\r\n?/g, '\n');
  return { text, format: { encoding, bom, eol } };
}

export function encode(text, format) {
  const t = format.eol === '\n' ? text : text.replace(/\n/g, format.eol);
  if (format.encoding === 'shift_jis') return encodeSjis(t);
  const body = new TextEncoder().encode(t);
  if (!format.bom) return body;
  const out = new Uint8Array(body.length + 3);
  out.set(BOM); out.set(body, 3);
  return out;
}

export function formatLabel(f) {
  const enc = f.encoding === 'shift_jis' ? 'Shift_JIS' : (f.bom ? 'UTF-8 BOM' : 'UTF-8');
  const eol = { '\n': 'LF', '\r\n': 'CRLF', '\r': 'CR' }[f.eol];
  return `${enc} · ${eol}`;
}

// ---- Shift_JIS エンコーダ ----
// ブラウザには SJIS のエンコーダが無いので、デコーダから逆引き表を作る(初回のみ・数十ms)
let sjisTable = null;
function buildSjisTable() {
  const map = new Map();
  const dec = new TextDecoder('shift_jis');
  for (let b = 0xa1; b <= 0xdf; b++) map.set(dec.decode(new Uint8Array([b])), b); // 半角カナ
  for (let hi = 0x81; hi <= 0xfc; hi++) {
    if (hi > 0x9f && hi < 0xe0) continue;
    for (let lo = 0x40; lo <= 0xfc; lo++) {
      if (lo === 0x7f) continue;
      const ch = dec.decode(new Uint8Array([hi, lo]));
      if (ch.length === 1 && ch !== '�' && !map.has(ch)) map.set(ch, (hi << 8) | lo);
    }
  }
  return map;
}

export class UnencodableError extends Error {
  constructor(chars) { super('Shift_JIS で保存できない文字: ' + chars.join(' ')); this.chars = chars; }
}

function encodeSjis(text) {
  sjisTable ??= buildSjisTable();
  const out = [];
  const bad = new Set();
  for (const ch of text) {
    const c = ch.codePointAt(0);
    if (c < 0x80) { out.push(c); continue; }
    const v = sjisTable.get(ch);
    if (v === undefined) { bad.add(ch); continue; }
    if (v > 0xff) out.push(v >> 8, v & 0xff); else out.push(v);
  }
  if (bad.size) throw new UnencodableError([...bad].slice(0, 10));
  return new Uint8Array(out);
}
