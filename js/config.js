// Google Cloud で作った値。ここに書くか、アプリの「設定」画面で入力する(設定画面の値が優先)。
// どちらも公開されて問題ない値(クライアントIDとAPIキーはブラウザに渡る前提のもの)。
export const DEFAULT_CONFIG = {
  clientId: '',      // 例: 1234567890-xxxx.apps.googleusercontent.com
  apiKey: '',        // 例: AIzaSy...(Picker 用。HTTPリファラ制限をかける)
  projectNumber: '', // 例: 1234567890(クライアントIDの先頭の数字と同じ)
};

const KEY = 'dt.config';

export function loadConfig() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch {}
  const c = { ...DEFAULT_CONFIG };
  for (const k of Object.keys(c)) if (saved[k]) c[k] = String(saved[k]).trim();
  // プロジェクト番号はクライアントIDの先頭から推測できる
  if (!c.projectNumber && /^\d+-/.test(c.clientId)) c.projectNumber = c.clientId.split('-')[0];
  return c;
}

export function saveConfig(c) {
  localStorage.setItem(KEY, JSON.stringify(c));
}

export function isConfigured(c = loadConfig()) {
  return !!(c.clientId && c.apiKey);
}
