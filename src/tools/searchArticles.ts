/**
 * Tool: search_articles
 *
 * Search PubMed for biomedical articles using standard PubMed syntax or
 * keywords. Returns a list of PMIDs plus metadata about the result set, and
 * optionally a short summary (title, year, journal) of each PMID.
 */

import { z } from 'zod';
import type { NcbiClient } from '../pubmed/client.js';
import type { ArticleSummary, SearchArticlesResponse } from '../pubmed/types.js';

// Sort parameter mapping: tool value → NCBI API value
const SORT_MAP: Record<string, string> = {
  relevance: 'relevance',
  pub_date: 'pub_date',
  author: 'Author',
  journal_name: 'JournalName',
};

const SEARCH_FIELDS = [
  'title',
  'tiab',
  'mesh',
  'author',
  'journal',
  'affiliation',
] as const;

export const searchArticlesSchema = {
  query: z
    .string()
    .min(1)
    .describe(
      'PubMed search query using standard PubMed syntax or plain keywords. ' +
        'Supports Boolean operators (AND, OR, NOT), field tags ([Title], [Author], ' +
        '[MeSH Terms], etc.), and date ranges.'
    ),
  max_results: z
    .number()
    .int()
    .min(1)
    .max(10000)
    .default(20)
    .optional()
    .describe('Maximum number of article IDs to return (default: 20, max: 10000).'),
  retstart: z
    .number()
    .int()
    .min(0)
    .default(0)
    .optional()
    .describe(
      'Zero-based offset of the first result to return. ' +
        'Use with max_results for pagination.'
    ),
  sort: z
    .enum(['relevance', 'pub_date', 'author', 'journal_name'])
    .default('relevance')
    .optional()
    .describe(
      'Sort order for results. ' +
        'relevance: most relevant first (default); ' +
        'pub_date: most recent first, for the latest literature or when paging ' +
        'through every result, since the relevance order can shift between requests; ' +
        'author: alphabetical by first author; ' +
        'journal_name: alphabetical by journal.'
    ),
  field: z
    .enum(SEARCH_FIELDS)
    .optional()
    .describe(
      'Optional PubMed field applied to every untagged term in the query: ' +
        'title, tiab (title/abstract), mesh, author, journal, or affiliation. ' +
        'This prevents cross-field automatic term mapping for those terms. ' +
        'An explicit field tag in the query takes precedence for the tagged term.'
    ),
  date_from: z
    .string()
    .optional()
    .describe(
      'Start of date range filter (YYYY/MM/DD, YYYY/MM, or YYYY). ' +
        'Applied to the date type specified by datetype. May be given without date_to.'
    ),
  date_to: z
    .string()
    .optional()
    .describe(
      'End of date range filter (YYYY/MM/DD, YYYY/MM, or YYYY). ' +
        'Applied to the date type specified by datetype. May be given without date_from.'
    ),
  datetype: z
    .enum(['pdat', 'edat', 'mdat'])
    .default('pdat')
    .describe(
      'Date type to filter on: ' +
        'pdat = publication date (default); ' +
        'edat = Entrez date (date added to PubMed); ' +
        'mdat = modification date.'
    ),
  include_summaries: z
    .boolean()
    .default(false)
    .describe(
      'Also return summaries: title, publication year, and journal abbreviation for ' +
        'each returned PMID, without abstracts (default false). Use it to screen the hits ' +
        'before calling get_article_metadata. Each summary adds about 200 characters ' +
        'per PMID, so keep max_results small (for example 100 or fewer) when this is true. ' +
        'If NCBI fails to return them, the PMIDs are still returned and summaries_error says why.'
    ),
};

/** PMIDs per ESummary request when include_summaries is true. */
const SUMMARY_BATCH_SIZE = 500;

export type SearchArticlesParams = {
  query: string;
  max_results?: number;
  retstart?: number;
  sort?: 'relevance' | 'pub_date' | 'author' | 'journal_name';
  field?: (typeof SEARCH_FIELDS)[number];
  date_from?: string;
  date_to?: string;
  datetype?: 'pdat' | 'edat' | 'mdat';
  include_summaries?: boolean;
};

export async function searchArticles(
  params: SearchArticlesParams,
  client: NcbiClient
): Promise<SearchArticlesResponse> {
  const retmax = params.max_results ?? 20;
  const retstart = params.retstart ?? 0;

  const result = await client.esearch({
    term: params.query,
    retmax,
    retstart,
    sort: SORT_MAP[params.sort ?? 'relevance'],
    ...(params.field ? { field: params.field } : {}),
    datetype: params.datetype ?? 'pdat',
    ...dateRange(params.date_from, params.date_to),
  });

  const total_count = parseInt(result.count, 10);
  const returned_count = result.idlist.length;
  const has_more = retstart + returned_count < total_count;

  const response: SearchArticlesResponse = {
    pmids: result.idlist,
    total_count,
    returned_count,
    query: params.query,
    query_translation: result.querytranslation ?? '',
    has_more,
    warnings: {
      phrases_ignored: result.warninglist?.phrasesignored ?? [],
      quoted_phrases_not_found: result.warninglist?.quotedphrasesnotfound ?? [],
      output_messages: result.warninglist?.outputmessages ?? [],
    },
    errors: {
      phrases_not_found: result.errorlist?.phrasesnotfound ?? [],
      fields_not_found: result.errorlist?.fieldsnotfound ?? [],
    },
  };
  if (params.include_summaries) {
    const { summaries, error } = await summarize(result.idlist, client);
    response.summaries = summaries;
    if (error) response.summaries_error = error;
  }
  return response;
}

/**
 * ESummary records for the PMIDs, in the same order, fetched in batches. A
 * failure does not lose the search result: it ends the fetching, and the
 * remaining PMIDs get an entry with an error.
 */
async function summarize(
  pmids: string[],
  client: NcbiClient
): Promise<{ summaries: ArticleSummary[]; error?: string }> {
  const summaries: ArticleSummary[] = [];
  for (let i = 0; i < pmids.length; i += SUMMARY_BATCH_SIZE) {
    const batch = pmids.slice(i, i + SUMMARY_BATCH_SIZE);
    let docsums: Awaited<ReturnType<NcbiClient['esummary']>>;
    try {
      docsums = await client.esummary(batch);
    } catch (err) {
      const missing = pmids.slice(i);
      const reason = err instanceof Error ? err.message : String(err);
      return {
        summaries: [
          ...summaries,
          ...missing.map((pmid) => ({
            pmid,
            title: '',
            year: '',
            journal: '',
            error: 'summary not retrieved; see summaries_error',
          })),
        ],
        error: `Summaries were not retrieved for ${missing.length} of ${pmids.length} PMIDs: ${reason}`,
      };
    }
    for (const pmid of batch) {
      const doc = docsums[pmid];
      const summary: ArticleSummary = {
        pmid,
        title: doc?.title ?? '',
        year: (doc?.sortpubdate || doc?.pubdate || '').match(/\d{4}/)?.[0] ?? '',
        journal: doc?.source ?? '',
      };
      if (!doc) summary.error = 'NCBI returned no summary for this PMID';
      else if (doc.error) summary.error = doc.error;
      summaries.push(summary);
    }
  }
  return { summaries };
}

// NCBI ESearch silently ignores mindate or maxdate unless both are sent, so a
// one-sided range is completed with an open bound on the other side.
const OPEN_MIN_DATE = '1000';
const OPEN_MAX_DATE = '3000';

function dateRange(
  from: string | undefined,
  to: string | undefined
): { mindate?: string; maxdate?: string } {
  if (!from && !to) return {};
  return { mindate: from || OPEN_MIN_DATE, maxdate: to || OPEN_MAX_DATE };
}
