# 変更履歴

[English](CHANGELOG.md) · **日本語**

このプロジェクトの主な変更を記録します。
書式は [Keep a Changelog](https://keepachangelog.com/ja/1.1.0/) に、バージョン番号は [セマンティック バージョニング](https://semver.org/lang/ja/) に従います。

## [Unreleased]

## [1.8.0] - 2026-12-26

### 追加

- stdio と HTTP の両方で、MCP プロトコルの 2026-07-28 版に対応しました。2025-11-25 版以前を使うクライアントも引き続き利用できます。

### 変更

- MCP TypeScript SDK を v2 に移行しました。ツールの名前、説明、引数、結果は変わりません。`tools/list` のスキーマは JSON Schema 2020-12 になり、`execution.taskSupport` は含まれなくなりました。また、ツールは実行中に変わらないため、サーバーは `tools.listChanged: false` を宣言します。
- ツールの引数が不正なときのエラーは、先頭の `MCP error -32602:` がなくなり、`pmids.0: must be a PMID (digits only)` のように引数名が先に来ます。存在しないツールを呼び出すと、`isError: true` のツール結果ではなく JSON-RPC エラー（`-32602`）を返します。

### 修正

- `get_full_text_article`（`pubmed fulltext`）が、`articles` と `errors` を PMCID の入力順で返すようになりました。これまでは NCBI の応答の順だったため、位置で取り出すと別の論文になることがありました。（[#105](https://github.com/DJMIMA/PubMed_MCP/issues/105)）
- NCBI の応答に PMCID の無い論文があるとき、`get_full_text_article` は位置から ID を推定しなくなりました。残った入力 ID が1つに決まるときだけ補います。（[#105](https://github.com/DJMIMA/PubMed_MCP/issues/105)）
- `PMC0123` のように先頭にゼロの付いた PMCID を渡したとき、`get_full_text_article` が、取得できた論文を「返されなかった」と報告することがなくなりました。

## [1.7.0] - 2026-12-25

### 追加

- `get_article_metadata` と `get_full_text_article`（`pubmed metadata` と `pubmed fulltext`）が、撤回・訂正・懸念表明のある論文で `notices` を返すようになりました。各項目には、種類（`type`）、通知の書誌情報（`citation`）、通知の PMID または PMCID が入ります。CLI は、撤回された論文と懸念表明のある論文を stderr にも表示します。

### 変更

- `search_articles`（`pubmed search`）は、`sort` の指定が無いとき関連度順で返すようになりました。主要な論文が先に出ます。これまでは NCBI の既定の順で、最近登録された論文が先に出ていました。見つかる論文は同じです。新しい順にするには `pub_date` を指定してください。
- `full_text` の上付きの文献番号を角括弧で書くようになりました。これまで `HLH-9466` となっていたものは `HLH-94[66]` になります。

### 修正

- 題名・抄録・全文で、指数の意味が保たれるようになりました。これまで `109/L`・`mg/m2` となっていたものは `10^9/L`・`mg/m^2` になります。PubMed の元データで上付きが失われている抄録は、引き続き `109/L` と表示されます。

## [1.6.0] - 2026-12-22

### 追加

- `get_article_metadata`（`pubmed metadata`）が、頁番号の無い論文で `citation.elocation_id`（PubMed の `ELocationID` のうち `pii` 型）を返すようになりました。論文番号の形（数字のみ、または `e` と数字）で、巻か号があるときは、`2020;7(1):e000489` のように `citation_text` にも入ります。`S0140-6736(20)30183-5` のようなその他の形は、返すだけで `citation_text` には入れません。（[#96](https://github.com/DJMIMA/PubMed_MCP/issues/96)）

### 変更

- NCBI へのリクエストが HTTP 502・503・504 で失敗したとき、HTTP 429 と同じく最大2回まで再試行するようになりました。（[#95](https://github.com/DJMIMA/PubMed_MCP/issues/95)）
- `search_articles` の `include_summaries`（`pubmed search --summaries true`）で概要を取得できなかったとき、全体を失敗にせず PMID を返すようになりました。理由は `summaries_error` に入り、概要の無い項目には `error` が付きます。CLI は stderr にも警告を出します。（[#95](https://github.com/DJMIMA/PubMed_MCP/issues/95)）
- `full_text` が論文の記載順になりました。段落・箇条書き・図・表・下位の節が、節の中の元の位置に出ます。これまでは、下位の節がその節の段落より前に、図と表が段落の後にまとめて出ていました。（[#94](https://github.com/DJMIMA/PubMed_MCP/issues/94)）

### 修正

- `get_full_text_article`（`pubmed fulltext`）が、節の直下にある箇条書きを1項目1行（`- ...`）で返すようになりました。囲み記事・引用・定義リストなどのブロック要素も返します。これまでは警告なしに抜けており、一部のガイドラインで推奨文が欠落していました（例：PMC7204798）。抄録の中の箇条書きも含めます。（[#94](https://github.com/DJMIMA/PubMed_MCP/issues/94)）

## [1.5.1] - 2026-12-15

### 変更

- `pubmed convert` は、`--id-type` が無いとき ID の形から種類を判定するようになりました。数字だけなら PMID、`PMC` で始まれば PMCID、`10.` で始まれば DOI とみなします。これまではすべて PMID とみなし、PMCID や DOI では終了コード 2 で止まっていました。種類の違う ID が混ざるときは従来どおりエラーになり、`PMC` の付かない PMC ID には引き続き `--id-type pmcid` が必要です。指定した `--id-type` に合わない ID があると、エラー文でその ID に合う種類を示します。（[#90](https://github.com/DJMIMA/PubMed_MCP/issues/90)）

### 修正

- `get_full_text_article`（`pubmed fulltext`）が、XML の本文の後ろの `<floats-group>` にある図と表も返すようになりました。NIH 著者原稿によくある形です（例：PMC10330221）。`full_text` の末尾に、本文中の表と同じ形式で入ります。これまでは抜けていました。（[#91](https://github.com/DJMIMA/PubMed_MCP/issues/91)）

## [1.5.0] - 2026-12-14

### 追加

- リリース時に Docker イメージ `ghcr.io/djmima/pubmed-mcp`（amd64 と arm64）を公開するようにしました。既定では HTTP モードで、`PORT` を空にすると stdio モードで起動します（`docker run --rm -i -e PORT= ghcr.io/djmima/pubmed-mcp`）。

### 変更

- HTTP モードの起動ログに、常に「WorkOS AuthKit」と出す代わりに、設定した `OAUTH_ISSUER` を表示するようにしました。
- HTTP モードで WorkOS AuthKit 以外の認可サーバーも使えることと、その条件を README に書きました。設定手順の例は引き続き WorkOS AuthKit です。
- HTTP モードを Google Cloud Run 以外の環境でも動かせることと、その条件を README に書きました。デプロイ手順の例は引き続き Cloud Run です。

## [1.4.0] - 2026-12-12

### 追加

- `get_article_metadata`（`pubmed metadata`）が、GeneReviews や StatPearls の項目のような書籍・書籍の章も返すようになりました。`journal` と `citation` は空になり、`book` に書名・出版者・年・NCBI Bookshelf のアクセッション番号・編者が入ります。`citation_text` は `Langer K, et al. Bloom Syndrome. In: Adam MP, et al, editors. GeneReviews®. Seattle (WA): University of Washington, Seattle; 1993-2026. PMID: 20301572` の形になります。これまでは、こうした記録は結果から抜けていました。（[#81](https://github.com/DJMIMA/PubMed_MCP/issues/81)）
- `get_article_metadata` が `errors` を返すようになりました。存在しない PMID など、PubMed が返さなかった PMID ごとに `{ pmid, error }` を1件入れます。`pubmed metadata` は、こうした PMID を stderr にも出します。（[#81](https://github.com/DJMIMA/PubMed_MCP/issues/81)）
- `pubmed-cli` スキルに、全文から複数の語を一度に探すときは1つのパターンに交替でまとめる（`grep -i -E 'a|b'`）例を加えました。Git for Windows に同梱の grep 3.0 は、`-i` と複数の `-e` を併用すると異常終了します。（[#83](https://github.com/DJMIMA/PubMed_MCP/issues/83)）

### 変更

- `get_article_metadata` は、PMID を指定した順に論文を返します。同じ PMID を2回指定したときは1件だけ返します。

## [1.3.0] - 2026-12-09

### 追加

- `search_articles` に `include_summaries`（`pubmed search --summaries true`）を追加しました。true にすると、返した各 PMID のタイトル・出版年・雑誌略称を NCBI ESummary から取得し、`summaries` として返します。抄録は含めません。メタデータを取得する前にヒットを絞り込むのに使えます。
- `get_article_metadata`（`pubmed metadata`）が、各論文の `citation_text` を返すようになりました。`Jumper J, et al. Nature. 2021;596(7873):583-589. PMID: 34265844. doi:10.1038/s41586-021-03819-2` のような1行の書誌情報です。頁や DOI など PubMed にない要素は省きます。`authors` が `none` のときも第一著者を含めます。
- `get_copyright_status`（`pubmed copyright`）が、`has_full_text` の理由を示す `availability` を返すようになりました。値は `open_access`、`author_manuscript`（NIH Public Access など。Open Access subset にも入っているかは `is_open_access` で分かります）、`pmc_other`、`pmc_web_only`（PMC に収載されているが、出版社が全文のダウンロードを許可していない）、`not_in_pmc`、`unknown` です。ライセンスコードの無い論文では、論文に書かれた利用条件（「This file is available for text mining.」など）を `license_text` で返します。（[#76](https://github.com/DJMIMA/PubMed_MCP/issues/76)）

### 変更

- `get_full_text_article`（`pubmed fulltext`）は、参考文献を `full_text` の末尾ではなく別の配列 `references`（1件1文字列）で返すようになりました。`full_text` を検索しても本文だけがヒットします。参考文献は `.articles[].references[]` で取り出せます。（[#74](https://github.com/DJMIMA/PubMed_MCP/issues/74)）
- `full_text` に表の中身を含めるようになりました。表の1行を1行に書き、セルを ` | ` で区切ります。複数の列や行にまたがるセルはそれぞれの位置に繰り返して書くので、どの値もその列の見出しの下に並びます。見出し行の後に `---` の行を入れ、表の脚注は表の後に続けます。これまでは、出版社が表を段落の中に置いていると1行の平文に連結され、そうでなければ表題だけになっていました。（[#75](https://github.com/DJMIMA/PubMed_MCP/issues/75)）
- 参考文献はあるが本文の無い PMC レコードについて、`get_copyright_status` は `has_full_text: false` を返します。`get_full_text_article` はこうした論文を `errors` に入れます。

### 修正

- `get_full_text_article` の参考文献の先頭に `..;():-. ,,,` のような句読点の連なりが入り、その後に区切りの無い要素が続く問題を修正しました。各参考文献は出版社が付けた句読点を元の位置に保ちます（例：`Chiaretti S, Vitale A, Cazzaniga G, et al. Clinico-biological features of …. Haematologica. 2013;98(11):1702-1710. PMID: 23716539 doi: 10.3324/haematol.2012.080432`）。XML に句読点の無い参考文献にも、同じ形式で句読点を付けます。（[#74](https://github.com/DJMIMA/PubMed_MCP/issues/74)）
- 全文中の数値（表のセルの `0.50` や `1.0` など）が末尾の 0 を失わなくなりました。

## [1.2.4] - 2026-11-26

### 変更

- HTTP モードで使う Express を 4 から 5 に更新しました。MCP SDK はすでに Express 5 に依存しているため、インストールされる Express は 1 つになります。HTTP モードの動作は変わりません。
- HTTP モードで OAuth トークンを検証する jose を 5 から 6 に更新しました。トークンの検証方法は変わりません。
- `.env` を読み込む dotenv を 17 から 18 に更新しました。サーバーと CLI は、読み込むときに余分な出力をしないままです。

## [1.2.3] - 2026-11-07

### 追加

- 変更履歴の英語版を追加しました。`CHANGELOG.md` が英語版、`CHANGELOG_ja.md` が日本語版です。どちらも npm パッケージに含めます。

### 修正

- npm パッケージに日本語版の README（`README_ja.md`）が含まれていなかったのを、含めるようにしました。

## [1.2.2] - 2026-11-06

### 変更

- npm パッケージの説明に CLI を加えました。

## [1.2.1] - 2026-11-05

### 修正

- `search_articles`（CLI の `pubmed search`）で、NCBI の検索サーバーの障害時に `Cannot read properties of undefined (reading 'length')` で失敗していたのを、NCBI が返したエラーメッセージ（例: `Search is temporarily unavailable`）を返すようにしました。NCBI は障害時に HTTP 200 で ID の一覧のない応答を返すことがあり、これを検索結果として扱っていました。

## [1.2.0] - 2026-11-04

### 追加

- CLI に `-v` / `--version` を追加しました。インストールされている `pubmed` のバージョンを表示します。

### 修正

- MCP サーバーが `initialize` の応答（`serverInfo.version`）でバージョンを常に `1.0.0` と返していたのを、`package.json` のバージョンを返すようにしました。

## [1.1.0] - 2026-11-04

### 変更

- **HTTP モードで `ALLOWED_SUBJECTS` を必須にしました。** 未設定または空のときは起動時に終了します。これまでは空のとき、認可サーバー（WorkOS AuthKit）で有効なトークンを取得できるユーザー全員が `/mcp` を使えました。
- HTTP モードで、`/mcp` への GET と DELETE に 405 を返すようにしました。ステートレスなサーバーには GET で開く SSE ストリームに送るものがなく、開いたままのストリームがサーバーインスタンスと Cloud Run のリクエストを占有していました。

### セキュリティ

- MCP サーバーが `.env` を起動時のカレントディレクトリから読み込んでいたのをやめ、パッケージ自身のルート（ソースからビルドした場合はリポジトリ直下）からだけ読み込むようにしました（CLI はもともとこの動作です）。MCP クライアントは開いているプロジェクトのディレクトリでサーバーを起動するため、そのプロジェクトの `.env` に `PORT` があると HTTP モードで起動し、`HTTPS_PROXY` と `NODE_TLS_REJECT_UNAUTHORIZED=0` があると NCBI への通信（API キーを含む）を第三者のプロキシが読み書きできました。
- ID を受け取るツール（`get_article_metadata`、`find_related_articles`、`get_copyright_status`、`get_full_text_article`、`convert_article_ids`）で、1 つの値に 1 つの ID だけを受け付けるようにしました。NCBI はカンマを ID の区切りとして扱うため、`"1,2,3"` のような値で 1 回あたりの上限を超える件数を取得できました。上限のなかった `find_related_articles` の `pmids` も 200 件までにしました。
- `lookup_article_by_citation` で、引用の各項目に含まれる `|` と改行を空白に置き換えるようにしました。どちらも ECitMatch の区切り文字なので、項目がずれたり別の引用として送られたりして、結果が別の引用に対応づけられるおそれがありました。
- NCBI へのリクエストに 60 秒のタイムアウトを設けました。応答のない接続で、ツールの呼び出し（HTTP モードではクライアントのリクエスト）が止まったままになることがなくなります。
- NCBI へのリクエストがリダイレクトされたときは、HTTPS で `*.ncbi.nlm.nih.gov` に向かうものだけをたどるようにしました。API キーはクエリ文字列に含まれ、リダイレクト先にも引き継がれます。
- エラーメッセージの中の API キーは、NCBI が返した本文のどこに現れても伏せるようにしました。ネットワークエラーには、API キーを含む axios のエラーオブジェクトを付けないようにしました。
- HTTP モードで、`exp` と `sub` のないアクセストークンを拒否するようにしました。
- HTTP モードで、リクエスト本文の JSON をトークンの検証後に解析するようにしました。不正な形式や大きすぎる本文などのエラーには、スタックトレースを含む HTML ではなく JSON を返し、`X-Powered-By` ヘッダーも送らないようにしました。Docker イメージでは `NODE_ENV=production` を設定し、依存パッケージのインストールスクリプトを実行しないようにしました。
- `@modelcontextprotocol/sdk`、`axios`、`express` の最低バージョンを、既知の脆弱性の修正を含むバージョンに上げました。
- GitHub Actions のアクションをコミット SHA で固定し、`actions/checkout` が認証情報を `.git` に残さないようにしました。

## [1.0.2] - 2026-11-03

### 変更

- README を英語にしました。日本語版は `README_ja.md` に移し、両方の冒頭に npm のバージョン・パッケージサイズ・ライセンス・Node.js のバージョン・CI のバッジと、言語の切り替えリンクを付けました。

## [1.0.1] - 2026-11-01

### 変更

- NCBI へのリクエストに付ける連絡先（`email` パラメータ）を、ダミーの `pubmed-mcp@example.com` から開発者の転送用アドレスに変更しました。NCBI の E-utilities 利用ガイドラインは、`email` に利用者ではなく開発者のアドレスを使うよう求めています。
- README の「ライセンス」の節で、NCBI の免責事項・著作権表示へのリンクをはっきり示しました。

## [1.0.0] - 2026-10-29

npm パッケージ [`@djmima/pubmed-mcp`](https://www.npmjs.com/package/@djmima/pubmed-mcp) として最初に公開した版です。

### 追加

- 7 つの MCP ツール: `search_articles`、`get_article_metadata`、`find_related_articles`、`lookup_article_by_citation`、`convert_article_ids`、`get_full_text_article`、`get_copyright_status`
- stdio と、OAuth で保護した Streamable HTTP の 2 つのトランスポート（`PORT` を設定すると HTTP モード）
- 同じツールをシェルから実行する `pubmed` CLI と、エージェント向けの Skill（`skills/pubmed-cli`）
- MIT License

[Unreleased]: https://github.com/DJMIMA/PubMed_MCP/compare/v1.8.0...HEAD
[1.8.0]: https://github.com/DJMIMA/PubMed_MCP/compare/v1.7.0...v1.8.0
[1.7.0]: https://github.com/DJMIMA/PubMed_MCP/compare/v1.6.0...v1.7.0
[1.6.0]: https://github.com/DJMIMA/PubMed_MCP/compare/v1.5.1...v1.6.0
[1.5.1]: https://github.com/DJMIMA/PubMed_MCP/compare/v1.5.0...v1.5.1
[1.5.0]: https://github.com/DJMIMA/PubMed_MCP/compare/v1.4.0...v1.5.0
[1.4.0]: https://github.com/DJMIMA/PubMed_MCP/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/DJMIMA/PubMed_MCP/compare/v1.2.4...v1.3.0
[1.2.4]: https://github.com/DJMIMA/PubMed_MCP/compare/v1.2.3...v1.2.4
[1.2.3]: https://github.com/DJMIMA/PubMed_MCP/compare/v1.2.2...v1.2.3
[1.2.2]: https://github.com/DJMIMA/PubMed_MCP/compare/v1.2.1...v1.2.2
[1.2.1]: https://github.com/DJMIMA/PubMed_MCP/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/DJMIMA/PubMed_MCP/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/DJMIMA/PubMed_MCP/compare/v1.0.2...v1.1.0
[1.0.2]: https://github.com/DJMIMA/PubMed_MCP/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/DJMIMA/PubMed_MCP/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/DJMIMA/PubMed_MCP/releases/tag/v1.0.0
