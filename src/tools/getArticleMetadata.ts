/**
 * Tool: get_article_metadata
 *
 * Retrieve full metadata (title, abstract, authors, MeSH terms, etc.) for one
 * or more PubMed articles identified by their PMIDs.
 */

import { z } from 'zod';
import type { NcbiClient } from '../pubmed/client.js';
import type {
  ArticleAuthor,
  ArticleMetadata,
  GetArticleMetadataResponse,
  ParsedPubmedArticle,
} from '../pubmed/types.js';
import { IMPORTANT_LEGAL_NOTICE } from '../pubmed/types.js';
import { pmidSchema } from '../utils/ids.js';
import { parsePubmedEfetchXml } from '../utils/xml.js';

/** PMIDs per request; the CLI splits longer lists into batches of this size. */
export const MAX_METADATA_PMIDS = 200;

const AUTHOR_MODES = ['all', 'first_last', 'first', 'none'] as const;
export type AuthorMode = (typeof AUTHOR_MODES)[number];

export const getArticleMetadataSchema = {
  pmids: z
    .array(pmidSchema)
    .min(1)
    .max(MAX_METADATA_PMIDS)
    .describe(
      'Array of PubMed IDs (PMIDs) to retrieve metadata for. ' +
        `Maximum ${MAX_METADATA_PMIDS} PMIDs per request.`
    ),
  authors: z
    .enum(AUTHOR_MODES)
    .default('all')
    .describe(
      'Which authors to return, to save context on long author lists:\n' +
        '  all        — every author (default)\n' +
        '  first_last — the first and last author (the last is usually the senior author)\n' +
        '  first      — the first author only\n' +
        '  none       — no authors\n' +
        'author_count always gives the full number of authors.'
    ),
  include_affiliations: z
    .boolean()
    .default(false)
    .describe(
      'Include the affiliations of each returned author (default false). ' +
        'Affiliations are repeated per author and often take most of the space; ' +
        'set true to get them.'
    ),
};

export type GetArticleMetadataParams = {
  pmids: string[];
  authors?: AuthorMode;
  include_affiliations?: boolean;
};

function selectAuthors(authors: ArticleAuthor[], mode: AuthorMode): ArticleAuthor[] {
  switch (mode) {
    case 'all':
      return authors;
    case 'first_last':
      return authors.length > 1 ? [authors[0], authors[authors.length - 1]] : authors;
    case 'first':
      return authors.slice(0, 1);
    case 'none':
      return [];
  }
}

function withoutAffiliations(author: ArticleAuthor): ArticleAuthor {
  const copy = { ...author };
  delete copy.affiliations;
  return copy;
}

/** "Smith J" for one person, "Smith J, et al" when there are more. */
function leadName(people: ArticleAuthor[], total: number): string {
  const first = people[0];
  if (!first) return '';
  const name = first.collective_name || `${first.last_name} ${first.initials}`.trim();
  if (!name) return '';
  return total > 1 ? `${name}, et al` : name;
}

/** "e000489" or "2000535"; other forms, such as "S0140-6736(20)30183-5", are publisher IDs. */
const ARTICLE_NUMBER = /^e?\d+$/i;

/**
 * One-line reference for a citation list, built from the article's fields:
 *   Jumper J, et al. Nature. 2021;596(7873):583-589. PMID: 34265844. doi:10.1038/s41586-021-03819-2
 * A book chapter follows the NLM style for chapters:
 *   Flanagan M, et al. Bloom Syndrome. In: Adam MP, et al., editors. GeneReviews. Seattle (WA): University of Washington, Seattle; 1993-2026. PMID: 20301572
 * An article number takes the place of missing pages once the article has a
 * volume or issue; before that, a number may be a publisher's internal ID.
 * Parts that PubMed does not give (volume, issue, pages, DOI, ...) are left out.
 * The first author comes from the full author list, so the `authors` option
 * does not change it.
 */
export function formatCitationText(article: ParsedPubmedArticle): string {
  const parts: string[] = [];

  const author = leadName(article.authors, article.author_count);
  if (author) parts.push(author);

  if (article.book) {
    const { book } = article;
    const isChapter = Boolean(article.title) && article.title !== book.title;
    if (isChapter) {
      parts.push(article.title);
      const editors = leadName(book.editors, book.editors.length);
      const editorNote = editors
        ? `${editors}, ${book.editors.length > 1 ? 'editors' : 'editor'}`
        : '';
      parts.push(`In: ${editorNote ? `${editorNote}. ` : ''}${book.title}`);
    } else if (book.title) {
      parts.push(book.title);
    }
    const publisher = [book.publisher_location, book.publisher].filter(Boolean).join(': ');
    const year = book.date_range ?? article.publication_date.year;
    const imprint = [publisher, year].filter(Boolean).join('; ');
    if (imprint) parts.push(imprint);
  } else {
    const journal = article.journal.iso_abbreviation || article.journal.title;
    if (journal) parts.push(journal);

    const { volume, issue, pages, elocation_id } = article.citation;
    const articleNumber =
      (volume || issue) && elocation_id && ARTICLE_NUMBER.test(elocation_id) ? elocation_id : '';
    const locator = pages || articleNumber;
    const source =
      article.publication_date.year +
      (volume || issue ? ';' : '') +
      (volume ?? '') +
      (issue ? `(${issue})` : '') +
      (locator ? `:${locator}` : '');
    if (source) parts.push(source);
  }

  parts.push(`PMID: ${article.identifiers.pmid}`);
  const doi = article.identifiers.doi ?? article.doi;
  return parts.map((part) => part.replace(/\.+$/, '')).join('. ') + (doi ? `. doi:${doi}` : '');
}

/** Error for a requested PMID that EFetch left out of its response. */
export const MISSING_PMID_ERROR =
  'PubMed EFetch did not return this PMID; it may not exist or may have been removed from PubMed.';

export async function getArticleMetadata(
  params: GetArticleMetadataParams,
  client: NcbiClient
): Promise<GetArticleMetadataResponse> {
  const xml = await client.efetch({
    db: 'pubmed',
    id: params.pmids,
    retmode: 'xml',
    rettype: 'abstract',
  });

  const mode = params.authors ?? 'all';
  const includeAffiliations = params.include_affiliations ?? false;

  const withoutAffiliationsIfNeeded = (people: ArticleAuthor[]) =>
    people.map((person) => (includeAffiliations ? person : withoutAffiliations(person)));

  const byPmid = new Map<string, ArticleMetadata>();
  for (const article of parsePubmedEfetchXml(xml)) {
    byPmid.set(article.identifiers.pmid, {
      ...article,
      citation_text: formatCitationText(article),
      authors: withoutAffiliationsIfNeeded(selectAuthors(article.authors, mode)),
      ...(article.book
        ? { book: { ...article.book, editors: withoutAffiliationsIfNeeded(article.book.editors) } }
        : {}),
    });
  }

  // Return the articles in the order requested, and name every requested PMID
  // that EFetch did not return: it leaves out unknown PMIDs without an error.
  const articles: ArticleMetadata[] = [];
  const errors: GetArticleMetadataResponse['errors'] = [];
  for (const pmid of new Set(params.pmids)) {
    // EFetch answers "0123" with PMID 123.
    const article = byPmid.get(pmid.replace(/^0+(?=\d)/, ''));
    if (article) articles.push(article);
    else errors.push({ pmid, error: MISSING_PMID_ERROR });
  }

  return {
    articles,
    errors,
    count: articles.length,
    important_legal_notice: IMPORTANT_LEGAL_NOTICE,
  };
}
