# MCP TypeScript SDK v2 への移行 — 設計書

- 日付: 2026-12-22
- 状態: 承認待ち
- 対象: PR 1（SDK v2 移行）。PR 2（Skills over MCP）は別の設計書で扱う

## 目的

MCP クライアントの利用者に、PubMed 検索のコツをスキルとして届けたい。Claude はプロトコル 2026-07-28 版で応答するサーバーからしかスキルを読まず、いま使っている SDK v1（`@modelcontextprotocol/sdk`）はこの版に対応する予定がない。そこで、先に SDK を v2 に移す。

v1 の修正提供が保証されているのは 2027-01-27 ごろまで（v2 公開の 2026-07-27 から「少なくとも6か月」）。1月中のリリースを目標にする。

## ゴール

- stdio と HTTP の両方で、2026-07-28 版と従来版（2025-11-25 以前）のクライアントに応答する。
- 7つのツールの名前、説明、引数、結果の JSON を変えない。
- OAuth の検証、エラー応答、リクエストサイズ上限を変えない。
- Cloud Run で、待機中の接続がインスタンスを動かし続けないようにする。

## やらないこと

- スキルの配信、`instructions` の追加（PR 2）
- ツールの追加や変更、`outputSchema` の導入
- 認証を SDK の `requireBearerAuth` に置き換えること。`auth.ts` は変更しない
- CLI の変更。CLI は SDK を使っていない

## 避けたい結果

- 移行後に、既存のクライアントやコネクタがつながらなくなる。
- 待機接続のせいで Cloud Run がゼロにスケールせず、費用が増える。

## 検討した方法

| 方法 | 長所 | 短所 |
|---|---|---|
| **A. v2 の `createMcpHandler` / `serveStdio` を使う（採用）** | 新旧両方の版に1つの実装で応答できる。PR 2 でスキルを足せる | HTTP の配線を書き換える |
| B. v2 のパッケージに替え、従来どおり transport に `connect()` する | 変更が最小 | 2026-07-28 版に応答しないので、スキルを配信できない |
| C. v1 のまま、新しい版とスキルを自作する | 移行が不要 | 仕様の実装を抱え込み、v1 の保守も終わりに向かう |

A を選んだのは、目的であるスキル配信に必要で、保守を SDK に任せられるため。

## 設計

### 依存関係

| パッケージ | 区分 |
|---|---|
| `@modelcontextprotocol/server` `^2.6.0` | dependencies |
| `@modelcontextprotocol/node` `^2.1.3` | dependencies |
| `@modelcontextprotocol/client` `^2.6.0` | devDependencies（テスト専用） |
| `@modelcontextprotocol/sdk` | 削除 |

`@modelcontextprotocol/express` は使わない。必要な `express()` の構成と認証はすでに自前で持っている。

公式の codemod は使わない。試したところ、`server.tool()` の説明文を `inputSchema` に、スキーマを `annotations` に入れる誤った変換をした。対象は4ファイルなので手で書き換える。

### `src/server.ts`

- `server.tool(name, description, shape, handler)` を `server.registerTool(name, { description, inputSchema: z.object(shape) }, handler)` に替える。
- `src/tools/` のスキーマは今の形（Zod の raw shape）のまま残し、登録時に `z.object()` で包む。CLI への影響を避けるため。
- ツール一覧は実行中に変わらないので、`capabilities: { tools: { listChanged: false } }` を宣言する。今は SDK が自動で `true` にしている。

### `src/http.ts`

- `/mcp` への POST を `toNodeHandler(createMcpHandler(() => createServer(ncbiClient), options))` に渡す。handler はアプリごとに1つ作り、`McpServer` はリクエストごとに SDK が作る。
- 順序は今と同じ `requireAuth` → `express.json()` → handler とし、解析済みの `req.body` を第3引数で渡す。サイズ上限は Express の 100 KB のまま変わらない。
- POST 以外に 405 を返すルートとエラーハンドラーは残す。
- `options`:
  - `maxSubscriptions: 0`: 下記「待機接続」を参照
  - `onerror`: `[http]` を付けて stderr に出す
- handler の Promise の失敗は捕まえて stderr に記録し、未送信なら JSON の 500 を返す（今の挙動を維持）。

### 待機接続

2026-07-28 版には、サーバーからの変更通知を待つ `subscriptions/listen` がある。POST で送られるので、今の「GET には 405」では防げない。試作では、既定の設定だと接続が開いたままになった。

`maxSubscriptions: 0` にすると、SDK が JSON-RPC エラー `-32603` を即座に返し、接続は残らない。`listChanged: false` と合わせて、クライアントが購読する理由もなくす。stdio は常駐プロセスなので制限しない。

### `src/index.ts`

- stdio は `serveStdio(() => createServer(sharedNcbiClient), { onerror })` にする。共有の NCBI クライアントを渡し、レート制限を1つに保つ。`onerror` は stderr に出す。
- 起動メッセージ、シグナル処理、HTTP モードの起動は変えない。

## 利用者から見える変化

試作版と v1 で、機能の宣言、`tools/list` の全文、引数エラー、存在しないツールの呼び出しを比べた。見つかった違いは次のとおり。

| 項目 | v1 | v2 |
|---|---|---|
| 対応プロトコル | 2025-11-25 まで | 2026-07-28 を追加 |
| `tools/list` の `$schema` | draft-07 | 2020-12 |
| `tools/list` の `execution.taskSupport` | `"forbidden"` | なし |
| 引数エラーの文面 | `MCP error -32602: Input validation error: … at pmids[0]` | `Input validation error: … pmids.0: …` |
| 存在しないツールの呼び出し | `isError: true` の結果 | JSON-RPC エラー `-32602` |
| `tools.listChanged` | `true` | `false`（こちらの指定による） |

## テスト

既存のテストは、`tests/server.test.ts` の import を替えるだけで全件通ることを試作で確認した（237件）。次を追加する。

- **HTTP:** 2026-07-28 版で接続し、`tools/list` と `tools/call` が通る。
- **HTTP:** 従来版の `initialize` から `tools/call` までが通る。
- **HTTP:** `subscriptions/listen` がすぐにエラーで終わり、接続が残らない。
- **サーバー:** `tools/list` に7つのツールが説明と引数つきで並ぶ。
- **CI の Docker 確認:** stdio で `server/discover` にも応答する。既存の `initialize` の確認は残す。

## ドキュメント

- `CLAUDE.md` と `AGENTS.md`: SDK の名前、ツール登録の書き方、待機接続を断る理由
- `CHANGELOG.md` と `CHANGELOG_ja.md`: `[Unreleased]` に上の「利用者から見える変化」を要約
- `README.md` と `README_ja.md`: SDK や対応プロトコルに触れた箇所があれば更新

## リリースと確認

`main` へのマージで Cloud Run に自動デプロイされるため、次の順に進める。

1. CI と同じ確認（typecheck、lint、test、build）と `npm audit` を通す。
2. ローカルで Claude Code から stdio でつなぎ、`/mcp` に Protocol 2026-07-28 と出ること、実際に検索できることを確かめる。
3. ローカルの HTTP モードで、認証あり・なしと新旧両方の版を確かめる。
4. マージ後、claude.ai のコネクタから検索できることを確かめる。
5. 1日ほど様子を見て、Cloud Run が使われていない間にゼロへ戻ることを確かめる。
6. 問題がなければ、移行だけを 1.7.0 としてリリースする。

不具合が出たら、Cloud Run のトラフィックを前のリビジョンに戻し、PR を revert する。npm には、手順5が済むまで公開しない。

## 実装者に任せること

- `registerTool` の整形、`onerror` の文言、テストヘルパーの構成
- 依存バージョンは、実装時点の v2 の最新にしてよい。その場合は `tools/list` の比較をやり直す
