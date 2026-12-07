# Drive テキスト

Google ドライブ上のテキストファイル(.txt)を、スマホのブラウザから直接開いて編集・上書き保存する PWA。

- Google Identity Services + Google Picker + `drive.file` スコープ(アプリで選んだ/作ったファイルにだけアクセス)
- 文字コード(UTF-8/BOM/Shift_JIS)と改行(LF/CRLF)を保持して保存
- 端末内の下書き自動保存、保存前の競合チェック
- ファイル種別は `js/editors.js` の `FILE_TYPES` に追加して拡張

初期設定(OAuth クライアントと API キーの作成)は [SETUP.md](SETUP.md) を参照。
クライアントID と API キーはコードに含めず、アプリの設定画面で入力する。
