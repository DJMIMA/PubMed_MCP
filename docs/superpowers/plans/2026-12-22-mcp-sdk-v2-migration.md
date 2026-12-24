# MCP SDK v2 移行 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 7つのツールの契約を変えずに SDK を v2 へ移し、2026-07-28 版と従来版の両方に応答する。

**Architecture:** `createServer()` は同期のファクトリーのまま残す。HTTP は `createMcpHandler` を `toNodeHandler` で Express に載せ、stdio は `serveStdio` で動かす。認証と Express のエラー処理は変えない。

**Tech Stack:** `@modelcontextprotocol/server`、`/node`、`/client`（テスト用）、Express 5、vitest

**Spec:** `docs/superpowers/specs/2026-12-22-mcp-sdk-v2-migration-design.md`

## Global Constraints

- ツールの名前、説明、引数、結果の JSON は変えない。`src/tools/`、`src/auth.ts`、CLI は変更しない。
- codemod は使わない。
- ログは stderr だけに出す。
- `CLAUDE.md` と `AGENTS.md`、英語版と日本語版の CHANGELOG は同じ内容にする。

## Review Focus

1. JSON だが JSON-RPC ではない本文 → 4xx の JSON。クラッシュしない（Task 2）
2. `Content-Type` が JSON でない POST → 415。ツールは動かない（Task 2）
3. 同時に来た複数のリクエスト → 注入した1つの NCBI クライアントを共有する（Task 2）
4. `subscriptions/listen` → すぐに終わる（Task 2）
5. stdio の入力が閉じたとき → プロセスが終了する（Task 3 の実機確認）

---

### Task 1: サーバー登録と stdio

**Files:** Modify `package.json`、`package-lock.json`、`src/server.ts`、`src/index.ts`、`tests/server.test.ts`

**Interfaces:** Produces `createServer(client?: NcbiClient): McpServer`（v2 の `McpServer`）

- [ ] v1 の `tools/list` の出力を保存する。
- [ ] 依存を入れ替える（`client` は devDependencies）。
- [ ] `tests/server.test.ts` の import を `@modelcontextprotocol/client` に替え、次のテストを足す: 7つのツール名がこの順で並び、全部に説明と `properties` がある。`getServerCapabilities()` が `{ tools: { listChanged: false } }` に等しい。存在しないツールは `code: -32602` で reject する。
- [ ] 失敗を確かめる: `npx vitest run tests/server.test.ts`
- [ ] `registerTool` と `z.object(<shape>)` に書き換え、`listChanged: false` を宣言する。stdio は `serveStdio(() => createServer(sharedNcbiClient), { onerror })` にする。
- [ ] テストが通り、`tools/list` の差分が設計書の表の項目だけであることを確かめる。

### Task 2: HTTP モード

**Files:** Modify `src/http.ts`、`tests/http.test.ts`

**Interfaces:** Consumes `createServer`。Produces `createHttpApp(ncbiClient: NcbiClient): express.Express`（変更なし）

- [ ] テストを足す: 従来版と `2026-07-28` 固定の `Client` で `listTools` が7件、`callTool('search_articles')` が成功する。`subscriptions/listen` は `error.code === -32603` で本文が終わる。Review Focus の 1〜3。
- [ ] 失敗を確かめる: `npx vitest run tests/http.test.ts`
- [ ] `/mcp` の POST を `requireAuth` → `express.json()` → `toNodeHandler(createMcpHandler(...))` にする。`maxSubscriptions: 0`、`onerror` は `[http]` を付けて stderr へ。Promise の失敗は記録し、未送信なら `{ error: 'Internal server error' }` を 500 で返す。
- [ ] テストが通ることを確かめる。

### Task 3: CI、文書、最終確認

**Files:** Modify `.github/workflows/ci.yml`、`CLAUDE.md`、`AGENTS.md`、`CHANGELOG.md`、`CHANGELOG_ja.md`

- [ ] CI の stdio 確認に `server/discover` を足し、`.result.supportedVersions` に `2026-07-28` があることを確かめる。
- [ ] 文書を設計書の「ドキュメント」どおりに直す。
- [ ] `npm run typecheck`、`npm run lint`、`npm test`、`npm run build`、`npm audit --omit=dev --audit-level=high` を通す。
- [ ] ビルドした stdio サーバーに Claude Code からつなぎ、入力を閉じると終了することも確かめる。
