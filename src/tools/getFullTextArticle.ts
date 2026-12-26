/**
 * Tool: get_full_text_article
 *
 * Retrieve the full text of articles from PubMed Central (PMC).
 * Full text is available for PMC articles whose publisher allows full-text
 * download (the same test get_copyright_status uses for has_full_text).
 * Articles not in PMC will return an error entry.
 */

import { z } from 'zod';
import type { NcbiClient } from '../pubmed/client.js';
import type { GetFullTextArticleResponse, FullTextArticle } from '../pubmed/types.js';
import { IMPORTANT_LEGAL_NOTICE } from '../pubmed/types.js';
import { pmcidSchema } from '../utils/ids.js';
import { parsePmcEfetchXml } from '../utils/xml.js';

/** PMCIDs per request; the CLI splits longer lists into batches of this size. */
export const MAX_FULL_TEXT_IDS = 20;

export const getFullTextArticleSchema = {
  pmc_ids: z
    .array(pmcidSchema)
    .min(1)
    .max(MAX_FULL_TEXT_IDS)
    .describe(
      'Array of PubMed Central IDs (PMCIDs) to retrieve full text for. ' +
        'PMCIDs must include the "PMC" prefix (e.g., ["PMC9583675", "PMC7984072"]). ' +
        'Articles without downloadable full text are excluded from articles ' +
        'and reported in errors.'
    ),
};

export type GetFullTextArticleParams = {
  pmc_ids: string[];
};

/** Strip the PMC prefix to get the numeric portion NCBI expects. */
function stripPmcPrefix(id: string): string {
  const trimmed = id.trim();
  return trimmed.toUpperCase().startsWith('PMC') ? trimmed.slice(3) : trimmed;
}

/** "pmc0123" and "123" both become "PMC123", the form EFetch returns. */
function normalizePmcId(id: string): string {
  return `PMC${stripPmcPrefix(id).replace(/^0+(?=\d)/, '')}`;
}

export async function getFullTextArticle(
  params: GetFullTextArticleParams,
  client: NcbiClient
): Promise<GetFullTextArticleResponse> {
  // NCBI efetch for PMC expects numeric IDs (without "PMC" prefix)
  const numericIds = params.pmc_ids.map(stripPmcPrefix);

  const xml = await client.efetch({
    db: 'pmc',
    id: numericIds,
    retmode: 'xml',
  });

  let parsedArticles: FullTextArticle[];
  try {
    parsedArticles = parsePmcEfetchXml(xml);
  } catch (err) {
    process.stderr.write(`PMC XML parse error: ${String(err)}\n`);
    return {
      important_legal_notice: IMPORTANT_LEGAL_NOTICE,
      articles: [],
      errors: params.pmc_ids.map((pmcid) => ({
        pmcid: normalizePmcId(pmcid),
        error: 'Failed to parse the PMC EFetch response.',
      })),
      count: 0,
    };
  }

  // EFetch does not return PMC articles in the order requested, so match them
  // to the requested IDs by PMCID, never by position.
  const requestedIds = [...new Set(params.pmc_ids.map(normalizePmcId))];
  const byPmcid = new Map<string, FullTextArticle>();
  const unmatched: FullTextArticle[] = [];
  for (const article of parsedArticles) {
    const { pmcid } = article.identifiers;
    const id = pmcid ? normalizePmcId(pmcid) : '';
    if (requestedIds.includes(id)) byPmcid.set(id, article);
    else unmatched.push(article);
  }

  // An article without a PMCID can only be the one requested ID that is left.
  const missingIds = requestedIds.filter((id) => !byPmcid.has(id));
  if (missingIds.length === 1 && unmatched.length === 1 && !unmatched[0].identifiers.pmcid) {
    const [article] = unmatched.splice(0);
    const [pmcid] = missingIds;
    byPmcid.set(pmcid, { ...article, identifiers: { ...article.identifiers, pmcid } });
  }

  const missingError = unmatched.some((article) => !article.identifiers.pmcid)
    ? 'PMC EFetch returned articles without a PMCID, so this ID could not be matched to an article.'
    : 'PMC EFetch did not return this article.';

  const articles: FullTextArticle[] = [];
  const errors: GetFullTextArticleResponse['errors'] = [];
  for (const pmcid of requestedIds) {
    const article = byPmcid.get(pmcid);
    if (!article) {
      errors.push({ pmcid, error: missingError });
    } else if (article.full_text.trim()) {
      articles.push(article);
    } else {
      errors.push({
        pmcid,
        error: 'Full text is not available from PMC EFetch for this article.',
      });
    }
  }
  // Keep text that could not be matched to a requested ID, after the rest.
  articles.push(...unmatched.filter((article) => article.full_text.trim()));

  return {
    important_legal_notice: IMPORTANT_LEGAL_NOTICE,
    articles,
    errors,
    count: articles.length,
  };
}
