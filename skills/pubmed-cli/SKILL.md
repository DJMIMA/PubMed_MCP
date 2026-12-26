---
name: pubmed-cli
description: Search PubMed and PubMed Central from the shell with the `pubmed` CLI, saving results as JSON files and extracting only the fields you need with jq. Use for literature searches, article metadata and abstracts, full text, citing or similar articles, PMID/PMCID/DOI conversion, citation lookup, and open-access checks when a shell is available and the `pubmed` command is installed. Prefer it over the PubMed MCP tools when results are large (metadata for more than a few articles, any full text) or will be reused.
---

# PubMed CLI

`pubmed` runs the same code as the PubMed MCP tools and prints the same JSON, to stdout or to a file. Save results to files and read them with `jq` so that large records never enter the context: metadata is about 5 KB per article, and one full text is 50–100 KB.

If `pubmed --help` fails, the CLI is not installed; use the PubMed MCP tools instead.

## Rules

1. Save anything larger than a PMID list with `-o <file>`, then read it with `jq`. Do not `cat` metadata or full-text files. With `-o`, the CLI prints a summary and the file size to stderr.
2. Pass all IDs to one invocation, as arguments or one per line on stdin with `-`. The CLI splits long lists into batches and paces requests under NCBI's rate limit. Do not run several `pubmed` processes in parallel; together they can exceed the limit.
3. Before concluding that a low or zero `total_count` means no literature exists, check `query_translation`, `warnings`, and `errors` in the search output.
4. Exit status is 0 on success, 1 when NCBI or a file operation fails, and 2 for invalid usage; the reason is on stderr. Use `set -o pipefail` in pipelines.
5. `pubmed metadata` and `pubmed fulltext` name retracted articles and those with an expression of concern on stderr. Do not cite one without telling the user; details are in `.notices[]`.
6. On Windows, run pipelines in Git Bash or PowerShell 7. In Windows PowerShell 5.1, write files with `-o` rather than `>`, which would save them as UTF-16.

## Commands

| Command | MCP tool | Input | IDs per request |
|---|---|---|---|
| `pubmed search <query>` | `search_articles` | query, or `-` for stdin | — |
| `pubmed metadata <pmid>...` | `get_article_metadata` | PMIDs | 200 |
| `pubmed related <pmid>...` | `find_related_articles` | PMIDs | 200 |
| `pubmed citation --journal J --year Y ...` | `lookup_article_by_citation` | options, or `--input <file\|->` with a JSON array or JSON Lines | 100 |
| `pubmed convert <id>... [--id-type pmid\|pmcid\|doi]` | `convert_article_ids` | IDs of one type, read from their form (`--id-type pmcid` for PMC IDs without the `PMC` prefix) | 200 |
| `pubmed fulltext <pmcid>...` | `get_full_text_article` | PMCIDs | 20 |
| `pubmed copyright <pmid>...` | `get_copyright_status` | PMIDs | 50 |

Options are the MCP parameters in kebab-case: `--max-results`, `--retstart`, `--sort`, `--field`, `--date-from`, `--date-to`, `--datetype`, `--summaries`, `--link-type`, `--id-type`, `--authors`, `--affiliations`. Run `pubmed <command> --help` for details.

Search results come in order of relevance. Use `--sort pub_date` for the latest literature, or when paging with `--retstart`, since the relevance order can shift between requests.

## Output fields

- search: `.pmids[]`, `.total_count`, `.has_more`, `.query_translation`, `.warnings`, `.errors`; with `--summaries true` also `.summaries[]` (`.pmid`, `.title`, `.year`, `.journal`, and `.error` when NCBI has no summary), and `.summaries_error` when NCBI failed to return them (the PMIDs are still complete)
- metadata: `.articles[]` with `.notices[]` (only when there are any: `.type` is `retraction`, `expression_of_concern`, `correction`, `retracted_and_republished`, or `corrected_and_republished`; `.citation`, `.pmid`), `.identifiers.pmid`, `.identifiers.doi`, `.identifiers.pmcid`, `.title`, `.abstract`, `.authors[]` (`.last_name`, `.fore_name`, `.initials`, `.collective_name` for group authors, `.affiliations[]` only with `--affiliations true`), `.author_count`, `.journal.title`, `.journal.iso_abbreviation`, `.publication_date.year`, `.mesh_terms[]`, `.keywords[]`, `.article_types[]`, `.citation` (`.volume`, `.issue`, `.pages`, or `.elocation_id` such as `e000489` when there are no pages), `.citation_text` (one-line reference: `Jumper J, et al. Nature. 2021;596(7873):583-589. PMID: 34265844. doi:...`; missing parts are left out); book records such as GeneReviews chapters have empty `.journal` and `.citation` and a `.book` (`.title`, `.publisher`, `.publisher_location`, `.date_range`, `.accession`, `.editors[]`); PMIDs that PubMed did not return in `.errors[]` (`.pmid`, `.error`), also named on stderr
- related: `.linksets[].linksetdbs[].links[]`; `citing_pmc_articles` gives PMC IDs without the `PMC` prefix
- citation: `.citations[]` with `.key` and `.pmid` (`""` when not found)
- convert: `.records[]` with `.pmid`, `.pmcid`, `.doi`, `."requested-id"`, `.errmsg`
- fulltext: `.articles[]` with `.identifiers.pmcid`, `.title`, `.full_text` (body only; list items as `- ...` lines; each table row on its own line, cells separated by ` | `; in NIH author manuscripts the figures and tables come after the body text; exponents as `10^9/L`, superscript citations as `[12]`), `.references[]` (one formatted reference each, label first), `.notices[]` (as for metadata, also with `.pmcid`); in input order, with unavailable IDs left out and listed in `.errors[]`, so select by `.identifiers.pmcid`, not by position
- copyright: `.statuses[]` with `.pmid`, `.pmcid`, `.has_full_text`, `.availability` (`open_access`, `author_manuscript`, `pmc_other`, `pmc_web_only`, `not_in_pmc`, `unknown`), `.license` or `.license_text`, `.is_open_access`

## Recipes

```bash
# Search, then check how PubMed interpreted the query
pubmed search 'TP53[tiab] AND myelodysplastic syndromes[mh]' --max-results 200 -o search.json
jq '{total_count, query_translation, warnings, errors}' search.json

# Screen the hits by title, year, and journal without fetching abstracts
pubmed search 'TP53[tiab] AND myelodysplastic syndromes[mh]' --max-results 200 --summaries true -o hits.json
jq -r '.summaries[] | [.pmid, .year, .journal, .title] | @tsv' hits.json

# Metadata for every hit, listed one line per article
jq -r '.pmids[]' search.json | pubmed metadata - -o meta.json
jq -r '.articles[] | [.identifiers.pmid, .publication_date.year, .journal.iso_abbreviation, .title] | @tsv' meta.json

# Smaller records: first and last author only (affiliations are left out unless --affiliations true)
# (`pubmed metadata --help` lists --authors all|first_last|first|none; .author_count is always the full count)
jq -r '.pmids[]' search.json | pubmed metadata - --authors first_last -o meta.json

# Reference list, one line per article (the first author is kept even with --authors none)
jq -r '.articles[].citation_text' meta.json > references.txt

# Retractions, expressions of concern, and corrections
jq -r '.articles[] | .identifiers.pmid as $p | .notices[]? | [$p, .type, .citation] | @tsv' meta.json

# One abstract
jq -r --arg p 34265844 '.articles[] | select(.identifiers.pmid == $p) | .abstract' meta.json

# Filter by a term in the title or abstract, or by article type
jq -c '.articles[] | select((.title + " " + .abstract) | test("venetoclax"; "i")) | {pmid: .identifiers.pmid, title}' meta.json
jq -r '.articles[] | select(.article_types | index("Review")) | .identifiers.pmid' meta.json

# Full text only where it is available; search it instead of reading it whole
jq -r '.pmids[]' search.json | pubmed copyright - -o rights.json
jq -r '.statuses[] | select(.has_full_text) | .pmcid' rights.json | pubmed fulltext - -o full.json
jq -r '.articles[] | select(.identifiers.pmcid == "PMC8371605") | .full_text' full.json | grep -n -i -C1 'resistance'
# Several terms at once: use one pattern with alternation. Git Bash's grep 3.0 aborts on -i with more than one -e.
jq -r '.articles[0].full_text' full.json | grep -n -i -E 'resistance|relapse'
jq -r '.articles[0].full_text' full.json | grep -A 20 '^Table 3'   # a table, row by row
jq -r '.articles[0].references[]' full.json | grep '^9\.'          # reference 9

# Articles citing a paper, as metadata
pubmed related 34265844 --link-type citing_pmc_articles -o citing.json
jq -r '.linksets[].linksetdbs[].links[]' citing.json | pubmed convert - --id-type pmcid -o citing_ids.json
jq -r '.records[].pmid // empty' citing_ids.json | pubmed metadata - -o citing_meta.json

# Resolve references from a JSON Lines file of {journal, year, volume, first_page, author}
pubmed citation --input refs.jsonl -o matched.json
jq -r '.citations[] | [.key, .pmid] | @tsv' matched.json
```
