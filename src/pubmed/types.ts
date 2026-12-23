/**
 * TypeScript types for PubMed MCP tool responses.
 * Tool names follow the Anthropic PubMed connector, but these shapes are this
 * server's own and are not kept in sync with that connector.
 */

// ─── search_articles ────────────────────────────────────────────────────────

export interface SearchArticlesWarnings {
  phrases_ignored: string[];
  quoted_phrases_not_found: string[];
  output_messages: string[];
}

/** NCBI ESearch query diagnostics, not transport or MCP execution errors. */
export interface SearchArticlesErrors {
  phrases_not_found: string[];
  fields_not_found: string[];
}

/** Short ESummary record for one PMID; error is set when NCBI had no summary. */
export interface ArticleSummary {
  pmid: string;
  title: string;
  year: string;
  /** Journal abbreviation as PubMed lists it, e.g. "N Engl J Med". */
  journal: string;
  error?: string;
}

export interface SearchArticlesResponse {
  pmids: string[];
  total_count: number;
  returned_count: number;
  query: string;
  query_translation: string;
  has_more: boolean;
  warnings: SearchArticlesWarnings;
  errors: SearchArticlesErrors;
  /** Present only when include_summaries is true; one entry per PMID, in order. */
  summaries?: ArticleSummary[];
  /**
   * Present only when ESummary failed: how many PMIDs have no summary, and why.
   * Their entries in summaries have empty fields and an error.
   */
  summaries_error?: string;
}

// ─── get_article_metadata ────────────────────────────────────────────────────

export interface ArticleIdentifiers {
  pmid: string;
  doi?: string;
  pii?: string;
  pmcid?: string;
}

export interface ArticleJournal {
  title: string;
  iso_abbreviation: string;
}

export interface ArticleAuthor {
  last_name: string;
  fore_name: string;
  initials: string;
  /** Group author (e.g. a study group); the name fields above are empty for it. */
  collective_name?: string;
  affiliations?: string[];
}

export interface ArticlePublicationDate {
  year: string;
  month?: string;
  day?: string;
}

export interface ArticleCitation {
  volume?: string;
  issue?: string;
  pages?: string;
  /**
   * PubMed's ELocationID of type pii, given when there are no pages: an article
   * number such as "e000489", or for some publishers an identifier such as
   * "S0140-6736(20)30183-5".
   */
  elocation_id?: string;
}

/** Book details for a PubMed record of a book or book chapter (e.g. GeneReviews). */
export interface ArticleBook {
  /** Title of the book; `title` holds the chapter title, or this again for a whole book. */
  title: string;
  publisher?: string;
  publisher_location?: string;
  /** Years the book covers when PubMed gives a range, e.g. "1993-2026" for a living book. */
  date_range?: string;
  /** NCBI Bookshelf accession, e.g. "NBK1116". */
  accession?: string;
  editors: ArticleAuthor[];
}

/**
 * A retraction, expression of concern, or correction published about an article.
 * retracted_and_republished and corrected_and_republished come from PubMed only.
 */
export interface ArticleNotice {
  type:
    | 'retraction'
    | 'expression_of_concern'
    | 'correction'
    | 'retracted_and_republished'
    | 'corrected_and_republished';
  /** Where the notice was published, e.g. "Lancet. 2010 Feb 6;375(9713):445. doi: ..."; may be empty. */
  citation: string;
  /** PMID of the notice itself. */
  pmid?: string;
  /** PMCID of the notice itself (full text only). */
  pmcid?: string;
}

export interface ArticleMetadata {
  /** Present only when there is a notice about the article; listed first so that it is not missed. */
  notices?: ArticleNotice[];
  identifiers: ArticleIdentifiers;
  title: string;
  abstract: string;
  doi?: string;
  journal: ArticleJournal;
  authors: ArticleAuthor[];
  /** Number of authors PubMed lists, even when `authors` was cut down. */
  author_count: number;
  publication_date: ArticlePublicationDate;
  keywords: string[];
  mesh_terms: string[];
  article_types: string[];
  language: string;
  citation: ArticleCitation;
  /** Present only for book records; journal and citation are then empty. */
  book?: ArticleBook;
  /** One-line reference, e.g. "Jumper J, et al. Nature. 2021;596(7873):583-589. PMID: 34265844. doi:10.1038/s41586-021-03819-2". */
  citation_text: string;
}

/** An article as parsed from PubMed XML, before the tool adds citation_text. */
export type ParsedPubmedArticle = Omit<ArticleMetadata, 'citation_text'>;

/** A requested PMID that PubMed did not return. */
export interface ArticleMetadataError {
  pmid: string;
  error: string;
}

export interface GetArticleMetadataResponse {
  articles: ArticleMetadata[];
  /** One entry per requested PMID missing from articles. */
  errors: ArticleMetadataError[];
  count: number;
  important_legal_notice: string;
}

// ─── find_related_articles ───────────────────────────────────────────────────

export interface LinksetDb {
  dbto: string;
  linkname: string;
  links: string[];
}

export interface Linkset {
  dbfrom: string;
  ids: string[];
  linksetdbs: LinksetDb[];
}

export interface FindRelatedArticlesResponse {
  linksets: Linkset[];
}

// ─── lookup_article_by_citation ──────────────────────────────────────────────

export interface CitationResult {
  journal: string;
  year: string;
  volume: string;
  first_page: string;
  author: string;
  pmid: string;
  key: string;
}

export interface LookupArticleByCitationResponse {
  citations: CitationResult[];
}

// ─── convert_article_ids ─────────────────────────────────────────────────────

export interface IdConversionRecord {
  pmid?: string;
  pmcid?: string;
  doi?: string;
  'requested-id': string;
  errmsg?: string;
  [key: string]: string | undefined;
}

export interface IdConversionRequest {
  warnings: string[];
  format: string;
  idtype: string;
  ids: string[];
  email: string;
  tool: string;
  echo: string;
  versions: string;
  showaiid: string;
}

export interface ConvertArticleIdsResponse {
  status: string;
  'response-date': string;
  request: IdConversionRequest;
  records: IdConversionRecord[];
}

// ─── get_full_text_article ───────────────────────────────────────────────────

export interface FullTextIdentifiers {
  pmcid: string;
  pmid?: string;
  doi?: string;
}

export interface FullTextArticle {
  /** Present only when PMC links a notice to the article; listed first so that it is not missed. */
  notices?: ArticleNotice[];
  identifiers: FullTextIdentifiers;
  title: string;
  abstract: string;
  doi?: string;
  /** Body text; list items are written as "- ..." lines, and tables are written one row per line with cells separated by " | ". */
  full_text: string;
  /** One entry per reference, label first, e.g. "1. Smith J, et al. Title. Source. 2020;1:2-3." */
  references?: string[];
}

export interface FullTextArticleError {
  pmcid: string;
  error: string;
}

export interface GetFullTextArticleResponse {
  important_legal_notice: string;
  articles: FullTextArticle[];
  errors: FullTextArticleError[];
  count: number;
}

// ─── get_copyright_status ────────────────────────────────────────────────────

/**
 * Why has_full_text is true or false:
 * - open_access: in the PMC Open Access subset, full text available
 * - author_manuscript: an author manuscript in PMC (for example under the NIH
 *   Public Access Policy), full text available; is_open_access says whether it
 *   is also in the Open Access subset
 * - pmc_other: in PMC, neither of the above, full text available
 * - pmc_web_only: in PMC, but the publisher does not allow EFetch to return the
 *   full text; it can usually be read on the PMC website
 * - not_in_pmc: no PMCID; only the PubMed abstract is available
 * - unknown: the ID Converter gave a PMCID but EFetch returned no record
 */
export type FullTextAvailability =
  | 'open_access'
  | 'author_manuscript'
  | 'pmc_other'
  | 'pmc_web_only'
  | 'not_in_pmc'
  | 'unknown';

export interface CopyrightStatus {
  pmid: string;
  pmcid?: string;
  has_full_text: boolean;
  availability: FullTextAvailability;
  license?: string;
  /** Terms from the article's <license> text, given when there is no license code. */
  license_text?: string;
  copyright_statement?: string;
  is_open_access?: boolean;
}

export interface GetCopyrightStatusResponse {
  statuses: CopyrightStatus[];
  count: number;
}

// ─── Shared constants ────────────────────────────────────────────────────────

export const IMPORTANT_LEGAL_NOTICE =
  'PubMed data is provided by the National Library of Medicine (NLM). ' +
  'When citing articles, include the complete DOI as required by the journal and publisher. ' +
  'Use of this data is subject to NLM copyright and terms of use. ' +
  'For PubMed Central full-text articles, proper attribution including the PMCID is required. ' +
  'See: https://www.ncbi.nlm.nih.gov/home/about/policies/';
