# Changelog

**English** · [日本語](CHANGELOG_ja.md)

All notable changes to this project are recorded in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.8.0] - 2026-12-26

### Added

- The server supports MCP protocol revision 2026-07-28 over stdio and HTTP. Clients that use 2025-11-25 or earlier keep working.

### Changed

- Moved to v2 of the MCP TypeScript SDK. Tool names, descriptions, arguments, and results are unchanged. `tools/list` now gives schemas as JSON Schema 2020-12 and leaves out `execution.taskSupport`, and the server declares `tools.listChanged: false`, since its tools never change while it runs.
- The error for invalid tool arguments no longer starts with `MCP error -32602:` and names the argument first, for example `pmids.0: must be a PMID (digits only)`. Calling a tool that does not exist returns a JSON-RPC error (`-32602`) instead of a tool result with `isError: true`.

### Fixed

- `get_full_text_article` (`pubmed fulltext`) returns `articles` and `errors` in the order of the PMCIDs given. They used to follow the order of NCBI's response, so picking an article by position could give a different one. ([#105](https://github.com/DJMIMA/PubMed_MCP/issues/105))
- When NCBI returns an article without a PMCID, `get_full_text_article` no longer guesses the ID from its position. It fills in the PMCID only when a single requested ID is left. ([#105](https://github.com/DJMIMA/PubMed_MCP/issues/105))
- `get_full_text_article` no longer reports an article as missing when its PMCID was given with leading zeros, such as `PMC0123`.

## [1.7.0] - 2026-12-25

### Added

- `get_article_metadata` and `get_full_text_article` (`pubmed metadata` and `pubmed fulltext`) return `notices` for articles that have been retracted, corrected, or given an expression of concern. Each entry has a `type`, the `citation` of the notice, and its PMID or PMCID. The CLI also names retracted articles and those with an expression of concern on stderr.

### Changed

- `search_articles` (`pubmed search`) sorts by relevance when `sort` is not given, so that key papers come first. It used to follow NCBI's default order, which lists recently added articles first. The articles found are the same; use `pub_date` for the newest first.
- Superscript reference citations in `full_text` are written in brackets: `HLH-94[66]` instead of `HLH-9466`.

### Fixed

- Exponents keep their meaning in titles, abstracts, and full text: `10^9/L` and `mg/m^2` instead of `109/L` and `mg/m2`. Some abstracts still show `109/L` because PubMed's own record has lost the superscript.

## [1.6.0] - 2026-12-22

### Added

- `get_article_metadata` (`pubmed metadata`) returns `citation.elocation_id`, PubMed's `ELocationID` of type `pii`, for articles without page numbers. When it is an article number (digits, or `e` and digits) and the article has a volume or issue, `citation_text` includes it, for example `2020;7(1):e000489`. Other forms, such as `S0140-6736(20)30183-5`, are returned but not cited. ([#96](https://github.com/DJMIMA/PubMed_MCP/issues/96))

### Changed

- Requests to NCBI that fail with HTTP 502, 503, or 504 are retried up to twice, as HTTP 429 already was. ([#95](https://github.com/DJMIMA/PubMed_MCP/issues/95))
- When `search_articles` with `include_summaries` (`pubmed search --summaries true`) cannot get the summaries, it returns the PMIDs instead of failing. `summaries_error` gives the reason, the entries without a summary have an `error`, and the CLI also warns on stderr. ([#95](https://github.com/DJMIMA/PubMed_MCP/issues/95))
- `full_text` follows the order of the article: paragraphs, lists, figures, tables, and subsections come where they stand in their section. Subsections used to come before the paragraphs of their section, and figures and tables after them. ([#94](https://github.com/DJMIMA/PubMed_MCP/issues/94))

### Fixed

- `get_full_text_article` (`pubmed fulltext`) includes lists placed directly under a section, one line per item (`- ...`), as well as boxed text, quotations, definition lists, and other block elements. They used to be missing without a warning, which left out the recommendations of some guidelines (for example PMC7204798). Lists in abstracts are included too. ([#94](https://github.com/DJMIMA/PubMed_MCP/issues/94))

## [1.5.1] - 2026-12-15

### Changed

- `pubmed convert` reads the ID type from the IDs when `--id-type` is not given: digits only are PMIDs, IDs starting with `PMC` are PMCIDs, and IDs starting with `10.` are DOIs. It used to treat every ID as a PMID and exit with status 2 for PMCIDs and DOIs. IDs of more than one type are still an error, and PMC IDs without the `PMC` prefix still need `--id-type pmcid`. When an ID does not fit the `--id-type` given, the error names the type it looks like. ([#90](https://github.com/DJMIMA/PubMed_MCP/issues/90))

### Fixed

- `get_full_text_article` (`pubmed fulltext`) includes the figures and tables that the XML keeps in `<floats-group>` after the body, as NIH author manuscripts often do (for example PMC10330221). They come at the end of `full_text`, in the same form as tables in the body. They used to be missing. ([#91](https://github.com/DJMIMA/PubMed_MCP/issues/91))

## [1.5.0] - 2026-12-14

### Added

- Releases publish a Docker image, `ghcr.io/djmima/pubmed-mcp`, for amd64 and arm64. It starts in HTTP mode by default, and in stdio mode when `PORT` is empty (`docker run --rm -i -e PORT= ghcr.io/djmima/pubmed-mcp`).

### Changed

- In HTTP mode, the startup log shows the configured `OAUTH_ISSUER` instead of always saying "WorkOS AuthKit".
- The README explains that HTTP mode works with authorization servers other than WorkOS AuthKit and lists the requirements they must meet. The setup steps still use WorkOS AuthKit as the example.
- The README explains that HTTP mode can run in environments other than Google Cloud Run and lists the requirements. The deployment steps still use Cloud Run as the example.

## [1.4.0] - 2026-12-12

### Added

- `get_article_metadata` (`pubmed metadata`) returns books and book chapters, such as GeneReviews and StatPearls entries. Their `journal` and `citation` are empty, `book` gives the book title, publisher, years, NCBI Bookshelf accession, and editors, and `citation_text` follows the form `Langer K, et al. Bloom Syndrome. In: Adam MP, et al, editors. GeneReviews®. Seattle (WA): University of Washington, Seattle; 1993-2026. PMID: 20301572`. These records used to be left out of the results. ([#81](https://github.com/DJMIMA/PubMed_MCP/issues/81))
- `get_article_metadata` returns `errors`, one `{ pmid, error }` entry for each requested PMID that PubMed did not return, for example one that does not exist. `pubmed metadata` also names these PMIDs on stderr. ([#81](https://github.com/DJMIMA/PubMed_MCP/issues/81))
- The `pubmed-cli` skill shows how to search full text for several terms at once with one alternation pattern (`grep -i -E 'a|b'`), and notes that the grep 3.0 bundled with Git for Windows aborts when `-i` is combined with more than one `-e`. ([#83](https://github.com/DJMIMA/PubMed_MCP/issues/83))

### Changed

- `get_article_metadata` returns articles in the order the PMIDs were requested, and a PMID requested twice once.

## [1.3.0] - 2026-12-09

### Added

- `search_articles` takes `include_summaries` (`pubmed search --summaries true`). When it is true, the result also has `summaries`: the title, publication year, and journal abbreviation of each returned PMID, from NCBI ESummary, without abstracts. Use it to screen hits before fetching their metadata.
- `get_article_metadata` (`pubmed metadata`) returns `citation_text` for each article, a one-line reference such as `Jumper J, et al. Nature. 2021;596(7873):583-589. PMID: 34265844. doi:10.1038/s41586-021-03819-2`. Parts that PubMed does not give, such as pages or a DOI, are left out. The first author is included even when `authors` is `none`.
- `get_copyright_status` (`pubmed copyright`) returns `availability`, the reason behind `has_full_text`: `open_access`, `author_manuscript` (for example NIH Public Access; `is_open_access` tells whether it is also in the Open Access subset), `pmc_other`, `pmc_web_only` (in PMC, but the publisher does not allow full-text download), `not_in_pmc`, or `unknown`. When an article has no license code, `license_text` gives the terms stated in it, such as "This file is available for text mining." ([#76](https://github.com/DJMIMA/PubMed_MCP/issues/76))

### Changed

- `get_full_text_article` (`pubmed fulltext`) returns references in a separate `references` array, one formatted string per reference, instead of at the end of `full_text`, so that searching `full_text` finds only the body. To get them, use `.articles[].references[]`. ([#74](https://github.com/DJMIMA/PubMed_MCP/issues/74))
- `full_text` now includes table contents, one table row per line with cells separated by ` | `. A cell spanning several columns or rows is repeated in each, so every value sits under its own column headings; a line of `---` follows the header rows. Table footnotes follow the table. Tables used to be run together into one line when the publisher placed them inside a paragraph, and were reduced to their caption otherwise. ([#75](https://github.com/DJMIMA/PubMed_MCP/issues/75))
- `get_copyright_status` reports `has_full_text: false` for a PMC record that has references but no body text; `get_full_text_article` lists such articles in `errors`.

### Fixed

- References in `get_full_text_article` no longer begin with a run of punctuation such as `..;():-. ,,,` followed by unpunctuated parts. Each reference keeps the punctuation the publisher gave, for example `Chiaretti S, Vitale A, Cazzaniga G, et al. Clinico-biological features of …. Haematologica. 2013;98(11):1702-1710. PMID: 23716539 doi: 10.3324/haematol.2012.080432`. References that carry no punctuation in the XML are punctuated in the same style. ([#74](https://github.com/DJMIMA/PubMed_MCP/issues/74))
- Numbers in full text, such as `0.50` or `1.0` in a table cell, keep their trailing zeros.

## [1.2.4] - 2026-11-26

### Changed

- Updated Express, used by HTTP mode, from 4 to 5. The MCP SDK already depends on Express 5, so only one copy of Express is now installed. HTTP mode behaves the same as before.
- Updated jose, which verifies OAuth tokens in HTTP mode, from 5 to 6. Tokens are checked the same way as before.
- Updated dotenv, which reads `.env`, from 17 to 18. The server and the CLI still print nothing extra when they load it.

## [1.2.3] - 2026-11-07

### Added

- Added an English changelog. `CHANGELOG.md` is now in English and `CHANGELOG_ja.md` in Japanese; both are included in the npm package.

### Fixed

- The npm package now includes the Japanese README (`README_ja.md`), which was missing.

## [1.2.2] - 2026-11-06

### Changed

- The npm package description now mentions the CLI.

## [1.2.1] - 2026-11-05

### Fixed

- `search_articles` (`pubmed search` in the CLI) failed with `Cannot read properties of undefined (reading 'length')` when NCBI's search servers had an outage. It now returns the error message NCBI sent (for example, `Search is temporarily unavailable`). During outages NCBI can answer with HTTP 200 and no list of IDs, and this response was treated as a search result.

## [1.2.0] - 2026-11-04

### Added

- Added `-v` / `--version` to the CLI. It prints the version of the installed `pubmed`.

### Fixed

- The MCP server always reported its version as `1.0.0` in the `initialize` response (`serverInfo.version`). It now reports the version in `package.json`.

## [1.1.0] - 2026-11-04

### Changed

- **`ALLOWED_SUBJECTS` is now required in HTTP mode.** The server exits at startup if it is unset or empty. Previously, when it was empty, anyone who could get a valid token from the authorization server (WorkOS AuthKit) could use `/mcp`.
- In HTTP mode, GET and DELETE requests to `/mcp` now return 405. A stateless server has nothing to send on an SSE stream opened by GET, and open streams tied up server instances and Cloud Run requests.

### Security

- The MCP server no longer loads `.env` from the current directory at startup. It loads it only from the package's own root (the repository root when built from source), as the CLI already did. MCP clients start the server in the directory of the open project, so a `PORT` in that project's `.env` started the server in HTTP mode, and `HTTPS_PROXY` with `NODE_TLS_REJECT_UNAUTHORIZED=0` let a third-party proxy read and modify traffic to NCBI, including the API key.
- Tools that take IDs (`get_article_metadata`, `find_related_articles`, `get_copyright_status`, `get_full_text_article`, `convert_article_ids`) now accept only one ID per value. NCBI treats commas as ID separators, so a value such as `"1,2,3"` could fetch more records than the per-call limit allows. `pmids` in `find_related_articles`, which had no limit, is now capped at 200.
- `lookup_article_by_citation` now replaces `|` and line breaks in each citation field with spaces. Both are ECitMatch delimiters, so they could shift fields or split a citation in two, and results could be matched to a different citation.
- Requests to NCBI now time out after 60 seconds, so a connection that never answers no longer leaves a tool call (in HTTP mode, the client's request) hanging.
- When a request to NCBI is redirected, only redirects over HTTPS to `*.ncbi.nlm.nih.gov` are followed. The API key is in the query string and is carried over to the redirect target.
- The API key is now masked in error messages wherever it appears in the body NCBI returned. Network errors no longer carry the axios error object, which contains the API key.
- In HTTP mode, access tokens without `exp` or `sub` are rejected.
- In HTTP mode, the JSON request body is parsed after the token is verified. Errors such as malformed or oversized bodies return JSON instead of HTML with a stack trace, and the `X-Powered-By` header is no longer sent. The Docker image sets `NODE_ENV=production` and does not run install scripts of dependencies.
- Raised the minimum versions of `@modelcontextprotocol/sdk`, `axios`, and `express` to releases that fix known vulnerabilities.
- Pinned GitHub Actions to commit SHAs, and `actions/checkout` no longer leaves credentials in `.git`.

## [1.0.2] - 2026-11-03

### Changed

- The README is now in English. The Japanese version moved to `README_ja.md`. Both start with badges for the npm version, package size, license, Node.js version, and CI, plus links to switch languages.

## [1.0.1] - 2026-11-01

### Changed

- Changed the contact address sent to NCBI (the `email` parameter) from the placeholder `pubmed-mcp@example.com` to the developer's forwarding address. NCBI's E-utilities usage guidelines ask for the developer's address in `email`, not the end user's.
- The "License" section of the README now links clearly to NCBI's disclaimer and copyright notice.

## [1.0.0] - 2026-10-29

The first release, published to npm as [`@djmima/pubmed-mcp`](https://www.npmjs.com/package/@djmima/pubmed-mcp).

### Added

- Seven MCP tools: `search_articles`, `get_article_metadata`, `find_related_articles`, `lookup_article_by_citation`, `convert_article_ids`, `get_full_text_article`, `get_copyright_status`
- Two transports: stdio, and Streamable HTTP protected by OAuth (HTTP mode when `PORT` is set)
- The `pubmed` CLI, which runs the same tools from the shell, and an agent skill (`skills/pubmed-cli`)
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
