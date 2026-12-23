/**
 * XML parsing utilities for NCBI E-utilities responses.
 *
 * PubMed returns XML by default from efetch.fcgi.
 * PMC full-text articles use the JATS XML format.
 */

import { XMLParser } from 'fast-xml-parser';
import type {
  ArticleAuthor,
  ArticleBook,
  ArticleCitation,
  ArticleIdentifiers,
  ArticleJournal,
  ArticleNotice,
  ArticlePublicationDate,
  FullTextArticle,
  FullTextIdentifiers,
  ParsedPubmedArticle,
} from '../pubmed/types.js';

// Tags that should always be parsed as arrays even when only one element exists
const ALWAYS_ARRAY_PUBMED = new Set([
  'PubmedArticle',
  'PubmedBookArticle',
  'Author',
  'ArticleId',
  'MeshHeading',
  'Keyword',
  'PublicationType',
  'AbstractText',
  'AffiliationInfo',
  'OtherAbstract',
  'ELocationID',
  'CommentsCorrections',
  'Grant',
  'AuthorList',
]);

const ALWAYS_ARRAY_PMC = new Set([
  'article',
  'article-id',
  'sec',
  'p',
  'ref',
  'fig',
  'table-wrap',
  'contrib',
  'aff',
  'kwd',
  'abstract',
  'list-item',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'td',
  'person-group',
  'name',
  'string-name',
  'pub-id',
]);

// PubMed titles and abstracts use mixed-content formatting tags. Unwrapping
// only these presentation elements preserves their text in sentence order.
const PUBMED_INLINE_TAGS_TO_UNWRAP = ['b', 'i', 'sup', 'sub', 'u'];

const PMC_INLINE_TAGS_TO_UNWRAP = [
  'bold',
  'italic',
  'monospace',
  'overline',
  'roman',
  'sans-serif',
  'sc',
  'strike',
  'styled-content',
  'sub',
  'sup',
  'underline',
  'xref',
  'ext-link',
  'uri',
  'email',
  'named-content',
];

// EFetch XML can carry characters as numeric character references (&#x2265;,
// &#233;); db=pubmed writes every non-ASCII character that way. They are decoded
// before parsing rather than through fast-xml-parser's htmlEntities option,
// which uses String.fromCharCode (garbling code points above U+FFFF) and decodes
// &#38; before &amp;, turning "&#38;amp;" into "&" instead of "&amp;". CDATA
// sections and comments are matched only so they can be skipped: references
// inside them are literal text.
const CHARACTER_REFERENCE_PATTERN =
  /<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|&#x([0-9a-fA-F]+);|&#([0-9]+);/g;

// Decoded characters that must stay escaped for the XML to remain well-formed.
const XML_SPECIAL_CHARACTER_ENTITIES = new Map([
  ['&', '&amp;'],
  ['<', '&lt;'],
  ['>', '&gt;'],
  ['"', '&quot;'],
  ["'", '&apos;'],
]);

// Unicode space separators other than U+0020, such as NBSP (U+00A0), thin space
// (U+2009) and narrow NBSP (U+202F). trimValues and extractText already treat
// them as whitespace; as plain spaces they are also collapsed by cleanPmcText.
const UNICODE_SPACE_PATTERN = /[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g;

// ─── PubMed efetch XML parser ─────────────────────────────────────────────────

const pubmedParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '_',
  textNodeName: '#text',
  parseAttributeValue: false,
  parseTagValue: true,
  // Keep article numbers as text ("0012345"): fast-xml-parser leaves a value
  // unparsed when this returns undefined.
  tagValueProcessor: (name, value) => (name === 'ELocationID' ? undefined : value),
  trimValues: true,
  isArray: (name) => ALWAYS_ARRAY_PUBMED.has(name),
});

// ─── PMC JATS XML parser ──────────────────────────────────────────────────────

const pmcParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '_',
  textNodeName: '#text',
  parseAttributeValue: false,
  // Keep every value as text: table cells such as "0.50" or "1.0" must not
  // lose their trailing zeros by passing through a number.
  parseTagValue: false,
  trimValues: true,
  isArray: (name) => ALWAYS_ARRAY_PMC.has(name),
});

// ─── PubMed XML → ArticleMetadata ─────────────────────────────────────────────

/**
 * Parse the XML returned by efetch.fcgi (db=pubmed) into ArticleMetadata objects.
 */
export function parsePubmedEfetchXml(xml: string): ParsedPubmedArticle[] {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const doc = pubmedParser.parse(normalizePubmedXml(xml)) as any;
  const articleSet = doc?.PubmedArticleSet ?? doc;
  const articles: unknown[] = asArray(articleSet?.PubmedArticle);
  // Books and book chapters (GeneReviews, StatPearls, ...) come as
  // PubmedBookArticle, after the journal articles of the same response.
  const books: unknown[] = asArray(articleSet?.PubmedBookArticle);

  return [
    ...articles.map((articleWrapper) => parsePubmedArticle(articleWrapper)),
    ...books.map((bookWrapper) => parsePubmedBookArticle(bookWrapper)),
  ];
}

function parseAuthors(authorNodes: unknown[]): ArticleAuthor[] {
  return authorNodes.map(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (a: any): ArticleAuthor => {
      const affiliations = asArray(a?.AffiliationInfo)
        .map((ai: unknown) => extractText((ai as Record<string, unknown>)?.Affiliation))
        .filter(Boolean);
      const collectiveName = extractText(a?.CollectiveName);
      return {
        last_name: extractText(a?.LastName),
        fore_name: extractText(a?.ForeName),
        initials: extractText(a?.Initials),
        ...(collectiveName ? { collective_name: collectiveName } : {}),
        ...(affiliations.length > 0 ? { affiliations } : {}),
      };
    }
  );
}

/** Authors from the AuthorList elements of a node whose Type is `type` ("authors" when absent). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function authorsOfType(node: any, type: 'authors' | 'editors'): ArticleAuthor[] {
  return asArray(node?.AuthorList)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .filter((list: any) => (list?._Type ?? 'authors') === type)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .flatMap((list: any) => parseAuthors(asArray(list?.Author)));
}

/** Collect PubMed ArticleId values by IdType from one or more ArticleIdList nodes. */
function articleIdsByType(...lists: unknown[]): Map<string, string> {
  const ids = new Map<string, string>();
  for (const list of lists) {
    for (const idNode of asArray((list as Record<string, unknown> | undefined)?.ArticleId)) {
      const idObj = idNode as Record<string, unknown>;
      const idType = String(idObj['_IdType'] ?? '');
      const idValue = String(idObj['#text'] ?? idNode ?? '');
      if (idType && idValue && !ids.has(idType)) ids.set(idType, idValue);
    }
  }
  return ids;
}

/**
 * Parse a PubmedBookArticle: a book or a chapter in one, such as a GeneReviews
 * entry. It has no journal, so journal and citation stay empty and book holds
 * the book title, publisher, and editors.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function parsePubmedBookArticle(wrapper: any): ParsedPubmedArticle {
  const doc = wrapper?.BookDocument ?? {};
  const book = doc?.Book ?? {};

  const ids = articleIdsByType(doc?.ArticleIdList, wrapper?.PubmedBookData?.ArticleIdList);
  const identifiers: ArticleIdentifiers = {
    pmid: String(doc?.PMID?.['#text'] ?? doc?.PMID ?? ''),
  };
  const doi = ids.get('doi');
  if (doi) identifiers.doi = doi;
  const pmcid = ids.get('pmc');
  if (pmcid) identifiers.pmcid = pmcid;

  const bookTitle = extractText(book?.BookTitle);
  const chapterTitle = extractText(doc?.ArticleTitle);

  // Chapter authors sit in BookDocument; the authors of a whole book in Book.
  const chapterAuthors = authorsOfType(doc, 'authors');
  const authors = chapterAuthors.length > 0 ? chapterAuthors : authorsOfType(book, 'authors');

  const pubDate = book?.PubDate ?? {};
  const publicationDate: ArticlePublicationDate = {
    year: extractText(pubDate?.Year) || extractText(pubDate?.MedlineDate)?.slice(0, 4) || '',
  };
  const month = extractText(pubDate?.Month);
  const day = extractText(pubDate?.Day);
  if (month) publicationDate.month = month;
  if (day) publicationDate.day = day;

  const bookInfo: ArticleBook = { title: bookTitle, editors: authorsOfType(book, 'editors') };
  const publisher = extractText(book?.Publisher?.PublisherName);
  const location = extractText(book?.Publisher?.PublisherLocation);
  const beginning = extractText(book?.BeginningDate?.Year);
  const ending = extractText(book?.EndingDate?.Year);
  const accession = ids.get('bookaccession');
  if (publisher) bookInfo.publisher = publisher;
  if (location) bookInfo.publisher_location = location;
  if (beginning && ending && beginning !== ending) bookInfo.date_range = `${beginning}-${ending}`;
  if (accession) bookInfo.accession = accession;

  const keywords = asArray(doc?.KeywordList?.Keyword)
    .map((k: unknown) => extractText(k))
    .filter(Boolean);
  const articleTypes = asArray(doc?.PublicationType ?? book?.PublicationType)
    .map((pt: unknown) => extractText(pt))
    .filter(Boolean);

  return {
    identifiers,
    title: chapterTitle || bookTitle,
    abstract: parseAbstract(doc?.Abstract),
    ...(identifiers.doi ? { doi: identifiers.doi } : {}),
    journal: { title: '', iso_abbreviation: '' },
    authors,
    author_count: authors.length,
    publication_date: publicationDate,
    keywords,
    mesh_terms: [],
    article_types: articleTypes,
    language: extractText(doc?.Language) || 'eng',
    citation: {},
    book: bookInfo,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function parsePubmedArticle(wrapper: any): ParsedPubmedArticle {
  const citation = wrapper?.MedlineCitation ?? {};
  const article = citation?.Article ?? {};
  const journal = article?.Journal ?? {};
  const journalIssue = journal?.JournalIssue ?? {};
  const pubDate = journalIssue?.PubDate ?? {};
  const pagination = article?.Pagination ?? {};
  const pubmedData = wrapper?.PubmedData ?? {};
  const articleIdList = asArray(pubmedData?.ArticleIdList?.ArticleId);

  // Identifiers
  const identifiers: ArticleIdentifiers = {
    pmid: String(citation?.PMID?.['#text'] ?? citation?.PMID ?? ''),
  };
  for (const idNode of articleIdList) {
    const idObj = idNode as Record<string, unknown>;
    const idType = String(idObj['_IdType'] ?? '');
    const idValue = String(idObj['#text'] ?? idNode ?? '');
    if (idType === 'doi') identifiers.doi = idValue;
    else if (idType === 'pii') identifiers.pii = idValue;
    else if (idType === 'pmc') identifiers.pmcid = idValue;
  }

  // Title
  const title = extractText(article?.ArticleTitle);

  // Abstract
  const abstractNode = article?.Abstract;
  const abstract = parseAbstract(abstractNode);

  // Journal
  const journalInfo: ArticleJournal = {
    title: extractText(journal?.Title),
    iso_abbreviation: extractText(journal?.ISOAbbreviation),
  };

  // Authors
  const authors = authorsOfType(article, 'authors');

  // Publication date
  const pubDateParsed: ArticlePublicationDate = {
    year: extractText(pubDate?.Year) || extractText(pubDate?.MedlineDate)?.slice(0, 4) || '',
  };
  const month = extractText(pubDate?.Month);
  const day = extractText(pubDate?.Day);
  if (month) pubDateParsed.month = month;
  if (day) pubDateParsed.day = day;

  // Keywords
  const keywordList = asArray(citation?.KeywordList?.Keyword);
  const keywords = keywordList.map((k: unknown) => extractText(k)).filter(Boolean);

  // MeSH terms
  const meshList = asArray(citation?.MeshHeadingList?.MeshHeading);
  const mesh_terms = meshList
    .map((m: unknown) => extractText((m as Record<string, unknown>)?.DescriptorName))
    .filter(Boolean);

  // Article types
  const pubTypeList = asArray(article?.PublicationTypeList?.PublicationType);
  const article_types = pubTypeList
    .map((pt: unknown) => extractText(pt))
    .filter(Boolean);

  // Language
  const language = extractText(article?.Language) || 'eng';

  // Citation
  const citationInfo: ArticleCitation = {};
  const volume = extractText(journalIssue?.Volume);
  const issue = extractText(journalIssue?.Issue);
  const pages = extractText(pagination?.MedlinePgn);
  if (volume) citationInfo.volume = volume;
  if (issue) citationInfo.issue = issue;
  if (pages) {
    citationInfo.pages = pages;
  } else {
    const elocationId = asArray(article?.ELocationID)
      .map((node) => node as Record<string, unknown>)
      .find((node) => node?._EIdType === 'pii' && node?._ValidYN !== 'N');
    const value = extractText(elocationId);
    if (value) citationInfo.elocation_id = value;
  }

  const notices = parsePubmedNotices(citation?.CommentsCorrectionsList);

  return {
    ...(notices.length > 0 ? { notices } : {}),
    identifiers,
    title,
    abstract,
    ...(identifiers.doi ? { doi: identifiers.doi } : {}),
    journal: journalInfo,
    authors,
    author_count: authors.length,
    publication_date: pubDateParsed,
    keywords,
    mesh_terms,
    article_types,
    language,
    citation: citationInfo,
  };
}

// RefType values that say something was published about this article. The
// opposite direction (RetractionOf, ErratumFor, ...) marks the notice itself.
const PUBMED_NOTICE_TYPES = new Map<unknown, ArticleNotice['type']>([
  ['RetractionIn', 'retraction'],
  ['RetractedandRepublishedIn', 'retracted_and_republished'],
  ['ExpressionOfConcernIn', 'expression_of_concern'],
  ['CorrectedandRepublishedIn', 'corrected_and_republished'],
  ['ErratumIn', 'correction'],
]);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function parsePubmedNotices(list: any): ArticleNotice[] {
  const notices: ArticleNotice[] = [];
  for (const node of asArray(list?.CommentsCorrections)) {
    const entry = node as Record<string, unknown>;
    const type = PUBMED_NOTICE_TYPES.get(entry?._RefType);
    if (!type) continue;
    const pmid = extractText(entry.PMID);
    notices.push({ type, citation: extractText(entry.RefSource), ...(pmid ? { pmid } : {}) });
  }
  return notices;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function parseAbstract(abstractNode: any): string {
  if (!abstractNode) return '';

  // Structured abstract: multiple AbstractText elements with Label attribute
  const texts = asArray(abstractNode?.AbstractText);
  if (texts.length === 0) return '';

  return texts
    .map((t: unknown) => {
      const label =
        (t as Record<string, string | undefined>)?._Label ??
        (t as Record<string, string | undefined>)?._NlmCategory;
      const text = extractText(t);
      if (label && label !== 'UNLABELED') {
        return `${label}: ${text}`;
      }
      return text;
    })
    .filter(Boolean)
    .join('\n');
}

// ─── PMC JATS XML → FullTextArticle ─────────────────────────────────────────

/**
 * Parse the XML returned by efetch.fcgi (db=pmc) into FullTextArticle objects.
 */
export function parsePmcEfetchXml(xml: string): FullTextArticle[] {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const doc = pmcParser.parse(normalizePmcXml(xml)) as any;
  const articleSet = doc?.['pmc-articleset'] ?? doc;
  const articles: unknown[] = asArray(articleSet?.article);

  return articles.map((a) => parsePmcArticle(a));
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function parsePmcArticle(article: any): FullTextArticle {
  const front = article?.front ?? {};
  const articleMeta = front?.['article-meta'] ?? {};
  const body = article?.body;
  const back = article?.back;

  // Identifiers
  const articleIds = asArray(articleMeta?.['article-id']);
  const identifiers: FullTextIdentifiers = { pmcid: '' };
  let doi: string | undefined;

  for (const idNode of articleIds) {
    const idObj = idNode as Record<string, unknown>;
    const idType = String(idObj['_pub-id-type'] ?? '');
    const idValue = extractText(idNode);
    if (idType === 'pmc' || idType === 'pmcid') {
      identifiers.pmcid = idValue.startsWith('PMC') ? idValue : `PMC${idValue}`;
    } else if (idType === 'pmid') {
      identifiers.pmid = idValue;
    } else if (idType === 'doi') {
      identifiers.doi = idValue;
      doi = idValue;
    }
  }

  // Title
  const title = cleanPmcText(extractText(articleMeta?.['title-group']?.['article-title']));

  // Abstract
  const abstractNodes = asArray(articleMeta?.abstract);
  const abstract = cleanPmcText(
    abstractNodes
      .map((a: unknown) => extractPmcAbstract(a))
      .join('\n')
  );

  // Body text; references are returned separately so that searching
  // full_text does not also hit reference titles. Author manuscripts (NIHMS)
  // often hold their figures and tables in <floats-group> after <back>; those
  // are appended to the body text. They are left out when there is no body
  // text, so that full_text (and has_full_text) still means the article text.
  const bodyText = body ? extractPmcSectionText(body) : '';
  const floatsText = bodyText.trim()
    ? extractPmcSectionText(article?.['floats-group'])
    : '';
  const full_text = cleanPmcText([bodyText, floatsText].filter(Boolean).join('\n'));
  const references = back ? extractPmcReferences(back) : [];
  const notices = parsePmcNotices(articleMeta?.['related-article']);

  return {
    ...(notices.length > 0 ? { notices } : {}),
    identifiers,
    title,
    abstract,
    ...(doi ? { doi } : {}),
    full_text,
    ...(references.length > 0 ? { references } : {}),
  };
}

// related-article-type values that say something was published about this
// article; "retracted-article" and "corrected-article" mark the notice itself.
const PMC_NOTICE_TYPES = new Map<unknown, ArticleNotice['type']>([
  ['retraction-forward', 'retraction'],
  ['expression-of-concern', 'expression_of_concern'],
  ['correction-forward', 'correction'],
]);

/**
 * Notices from the <related-article> elements of <article-meta>. Those inside
 * references are about the cited article, so they must not be passed in.
 */
function parsePmcNotices(relatedArticles: unknown): ArticleNotice[] {
  const notices: ArticleNotice[] = [];
  for (const node of asArray(relatedArticles)) {
    const related = node as Record<string, unknown>;
    const type = PMC_NOTICE_TYPES.get(related?.['_related-article-type']);
    if (!type) continue;

    // IDs come as <pub-id> elements or, in short entries, only as the link.
    const linkType = related['_ext-link-type'];
    const href = extractText(related['_xlink:href']);
    const idOf = (idType: string) =>
      extractText(
        asArray(related['pub-id']).find(
          (id) => (id as Record<string, unknown>)?.['_pub-id-type'] === idType
        )
      );
    const pmid = idOf('pmid') || (linkType === 'pubmed' ? href : '');
    const pmcid = idOf('pmcid') || (linkType === 'pmc' ? href : '');
    const doi = idOf('doi') || (linkType === 'doi' ? href : '');

    const citation = formatElementCitation({
      'article-title': related['article-title'],
      source: related.source ?? related['_journal-id'],
      year: (related.date as Record<string, unknown> | undefined)?.year,
      volume: related.volume ?? related._vol,
      issue: related.issue ?? related._issue,
      fpage: related.fpage ?? related._page,
      lpage: related.lpage,
      'elocation-id': related['elocation-id'] ?? related['_elocation-id'],
    });
    notices.push({
      type,
      citation: cleanPmcText([citation, doi && `doi: ${doi}`].filter(Boolean).join(' ')),
      ...(pmid ? { pmid } : {}),
      ...(pmcid ? { pmcid } : {}),
    });
  }
  return notices;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function extractPmcAbstract(abstractNode: any): string {
  if (!abstractNode) return '';
  const lines: string[] = [];
  for (const [tag, child] of blockChildren(abstractNode)) {
    if (tag !== 'sec') {
      lines.push(...formatPmcBlock(tag, child));
      continue;
    }
    // A section of a structured abstract: "Title: text", then any lists.
    const { inline, blocks } = splitInlineAndBlocks(child);
    const title = extractText((child as Record<string, unknown>)?.title);
    lines.push([title, inline.join(' ')].filter(Boolean).join(': '), ...blocks);
  }
  return lines.filter(Boolean).join('\n');
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function extractPmcSectionText(node: any): string {
  if (!node || typeof node !== 'object') return '';

  const title = extractText(node.title);
  const blocks = blockChildren(node).flatMap(([tag, child]) => formatPmcBlock(tag, child));
  return [title, ...blocks].filter(Boolean).join('\n');
}

/**
 * Children of a block element that are not body text of their own: headings,
 * which the caller writes first; metadata; references, which are returned
 * separately; and files, whose captions are not article text.
 */
const NON_BLOCK_KEYS = new Set([
  'title',
  'label',
  'caption',
  'sec-meta',
  'object-id',
  'ref-list',
  'graphic',
  'media',
  'supplementary-material',
]);

/** Children of a block element as [tag, node] pairs, in document order. */
function blockChildren(node: unknown): Array<[string, unknown]> {
  if (typeof node === 'string') return [['#text', node]];
  if (!node || typeof node !== 'object') return [];
  return Object.entries(node)
    .filter(([tag]) => !tag.startsWith('_') && !NON_BLOCK_KEYS.has(tag))
    .flatMap(([tag, value]) => asArray(value).map((child): [string, unknown] => [tag, child]))
    .sort(([tagA, a], [tagB, b]) => documentPosition(tagA, a) - documentPosition(tagB, b));
}

/** Position written by markBlockPositions; text comes first, unmarked elements last. */
function documentPosition(tag: string, node: unknown): number {
  if (tag === '#text') return -1;
  const position = (node as Record<string, unknown> | null)?.[`_${POSITION_ATTRIBUTE}`];
  return position === undefined ? Number.MAX_SAFE_INTEGER : Number(position);
}

/**
 * Write one block element as text, one entry per line or table. An element
 * without a format of its own is written as plain text rather than dropped.
 */
function formatPmcBlock(tag: string, node: unknown): string[] {
  switch (tag) {
    case 'sec':
      return [extractPmcSectionText(node)];
    case 'p': {
      const { text, blocks } = splitParagraph(node);
      return [text, ...blocks];
    }
    case 'fig':
    case 'table-wrap':
    case 'table-wrap-group':
      return extractPmcFloats({ [tag]: node });
    case 'list':
      return [
        blockHeading(node),
        ...asArray((node as Record<string, unknown>)?.['list-item']).flatMap(formatListItem),
      ];
    case 'def-list':
      return [
        blockHeading(node),
        ...asArray((node as Record<string, unknown>)?.['def-item']).flatMap(formatDefItem),
        // A nested <def-list> follows the items of its parent.
        ...asArray((node as Record<string, unknown>)?.['def-list']).flatMap((nested) =>
          formatPmcBlock('def-list', nested)
        ),
      ];
    case 'boxed-text':
    case 'disp-quote':
    case 'fig-group':
    case 'glossary':
    case 'statement':
      return [
        blockHeading(node),
        ...blockChildren(node).flatMap(([childTag, child]) => formatPmcBlock(childTag, child)),
      ];
    default:
      return [extractText(node)];
  }
}

/** The "label: title" or "label: caption" line of a block, or '' when it has none. */
function blockHeading(node: unknown): string {
  const n = node as Record<string, unknown> | null;
  return [n?.label, n?.title, n?.caption].map(extractText).filter(Boolean).join(': ');
}

/** "- text" for a <list-item>, followed by the lines of any nested list. */
function formatListItem(item: unknown): string[] {
  const { label: labelNode, title } = (item ?? {}) as Record<string, unknown>;
  const label = extractText(labelNode);
  // A label that is only a bullet character would repeat the "-".
  const lead = [/[\p{L}\p{N}]/u.test(label) ? label : '', extractText(title)];
  const { inline, blocks } = splitInlineAndBlocks(item);
  const text = [...lead, ...inline].filter(Boolean).join(' ');
  return [text && `- ${text}`, ...blocks];
}

/** "- term: definition" for a <def-item>. */
function formatDefItem(item: unknown): string[] {
  const { term, def } = (item ?? {}) as Record<string, unknown>;
  const defs = asArray(def).map(splitInlineAndBlocks);
  const definition = defs.flatMap(({ inline }) => inline).join(' ');
  const text = [extractText(term), definition].filter(Boolean).join(': ');
  return [text && `- ${text}`, ...defs.flatMap(({ blocks }) => blocks)];
}

/** Separate the paragraph text of a node from the blocks written on their own lines. */
function splitInlineAndBlocks(node: unknown): { inline: string[]; blocks: string[] } {
  const inline: string[] = [];
  const blocks: string[] = [];
  for (const [tag, child] of blockChildren(node)) {
    if (tag === 'p' || tag === '#text') {
      const paragraph = splitParagraph(child);
      if (paragraph.text) inline.push(paragraph.text);
      blocks.push(...paragraph.blocks);
    } else {
      blocks.push(...formatPmcBlock(tag, child));
    }
  }
  return { inline, blocks };
}

/** Elements inside <p> that are written after its text, on lines of their own. */
const BLOCK_KEYS = new Set([
  'fig',
  'fig-group',
  'table-wrap',
  'table-wrap-group',
  'list',
  'def-list',
  'boxed-text',
  'disp-quote',
]);

/** Some publishers place figures, tables, and lists inside <p>. */
function splitParagraph(p: unknown): { text: string; blocks: string[] } {
  if (!p || typeof p !== 'object') return { text: extractText(p), blocks: [] };
  const inline = Object.fromEntries(Object.entries(p).filter(([key]) => !BLOCK_KEYS.has(key)));
  return {
    text: extractText(inline),
    blocks: blockChildren(p)
      .filter(([tag]) => BLOCK_KEYS.has(tag))
      .flatMap(([tag, child]) => formatPmcBlock(tag, child)),
  };
}

/** Figures and tables that are direct children of a node, as text blocks. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function extractPmcFloats(node: any): string[] {
  const parts: string[] = [];
  for (const fig of asArray(node?.fig)) {
    const label = extractText((fig as Record<string, unknown>)?.label);
    const caption = extractText((fig as Record<string, unknown>)?.caption);
    if (label || caption) parts.push([label, caption].filter(Boolean).join(': '));
  }
  const tableWraps = [
    ...asArray(node?.['table-wrap']),
    ...asArray(node?.['table-wrap-group']).flatMap((group) =>
      asArray((group as Record<string, unknown>)?.['table-wrap'])
    ),
  ];
  for (const tableWrap of tableWraps) {
    const text = formatPmcTableWrap(tableWrap);
    if (text) parts.push(text);
  }
  return parts;
}

/**
 * Write a JATS <table-wrap> as text: a "label: caption" line, then one line per
 * table row with cells separated by " | ", then the table footnotes. Cells that
 * span several columns or rows are repeated in each column and row they cover,
 * so every value lines up under its own column headings. A cell that spans the
 * whole row (a group heading such as "Age (years)") is written once. A line of
 * dashes follows the <thead> rows.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function formatPmcTableWrap(tableWrap: any): string {
  const lines: string[] = [];
  const label = extractText(tableWrap?.label);
  const caption = extractText(tableWrap?.caption);
  if (label || caption) lines.push([label, caption].filter(Boolean).join(': '));

  const tables = [
    ...asArray(tableWrap?.table),
    ...asArray(tableWrap?.alternatives).flatMap((alt) =>
      asArray((alt as Record<string, unknown>)?.table)
    ),
  ];
  for (const table of tables) lines.push(...formatPmcTable(table));

  const foot = extractText(tableWrap?.['table-wrap-foot']);
  if (foot) lines.push(foot);

  return lines.join('\n');
}

interface TableCell {
  text: string;
  colspan: number;
  rowspan: number;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function formatPmcTable(table: any): string[] {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rowsOf = (group: any): unknown[] => asArray(group?.tr);
  const headRows = asArray(table?.thead).flatMap(rowsOf);
  const bodyRows = [
    ...rowsOf(table),
    ...asArray(table?.tbody).flatMap(rowsOf),
    ...asArray(table?.tfoot).flatMap(rowsOf),
  ];
  if (headRows.length + bodyRows.length === 0) return [];

  const readRow = (tr: unknown): TableCell[] =>
    asArray((tr as Record<string, unknown>)?.td).map((td) => {
      const cell = td as Record<string, unknown>;
      return {
        text: extractText(td).replace(/\s+/g, ' ').trim().replace(/\|/g, '\\|'),
        colspan: spanOf(cell?._colspan),
        rowspan: spanOf(cell?._rowspan),
      };
    });
  const rows = [...headRows, ...bodyRows].map(readRow);
  const grid = layOutTable(rows);
  const width = Math.max(0, ...grid.map((row) => row.length));

  const lines: string[] = [];
  grid.forEach((row, index) => {
    const cells = rows[index];
    const spansRow = width > 1 && cells.length === 1 && cells[0].colspan >= width;
    const values = spansRow
      ? [cells[0].text]
      : Array.from({ length: width }, (_, col) => row[col] ?? '');
    lines.push(`| ${values.join(' | ')} |`);
    if (index === headRows.length - 1 && bodyRows.length > 0) {
      lines.push(`|${' --- |'.repeat(width)}`);
    }
  });
  return lines;
}

/** Place cells on a grid, repeating each cell over the columns and rows it spans. */
function layOutTable(rows: TableCell[][]): string[][] {
  const grid: string[][] = rows.map(() => []);
  rows.forEach((cells, r) => {
    let col = 0;
    for (const cell of cells) {
      while (grid[r][col] !== undefined) col++;
      for (let dr = 0; dr < cell.rowspan && r + dr < rows.length; dr++) {
        for (let dc = 0; dc < cell.colspan; dc++) {
          grid[r + dr][col + dc] = cell.text;
        }
      }
      col += cell.colspan;
    }
  });
  return grid;
}

function spanOf(value: unknown): number {
  const n = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 100) : 1;
}

/** One line per reference: its label and the citation text. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function extractPmcReferences(back: any): string[] {
  const references: string[] = [];
  for (const node of findNodesByKey(back, 'ref-list')) {
    for (const ref of asArray((node as Record<string, unknown>)?.ref)) {
      const r = ref as Record<string, unknown>;
      const label = extractText(r?.label);
      const text = cleanPmcText(formatPmcReference(r)).replace(/\s+/g, ' ');
      const line = [label, text].filter(Boolean).join(' ');
      if (line) references.push(line);
    }
  }
  return references;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function formatPmcReference(ref: any): string {
  const holder = asArray(ref?.['citation-alternatives'])[0] ?? ref;
  // <mixed-citation> and <citation> were flattened to text with their own
  // punctuation by flattenMixedCitations before parsing.
  const mixed = asArray(holder?.['mixed-citation'] ?? holder?.citation)[0];
  if (mixed !== undefined) return extractText(mixed);
  const structured = asArray(holder?.['element-citation'] ?? holder?.['nlm-citation'])[0];
  if (structured !== undefined) {
    return formatElementCitation(structured) || extractText(structured);
  }
  return '';
}

/**
 * Format an <element-citation>, which holds its parts without punctuation, in
 * the style "Authors. Title. Source. Year;Volume(Issue):Pages. PMID: … doi: …".
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function formatElementCitation(citation: any): string {
  const groups = asArray(citation?.['person-group']);
  const authorGroup =
    groups.find(
      (g) => (g as Record<string, unknown>)?.['_person-group-type'] === 'author'
    ) ?? groups[0];
  const people = [authorGroup ?? {}, citation].flatMap((holder) => {
    const h = holder as Record<string, unknown>;
    return [...asArray(h?.name), ...asArray(h?.['string-name'])].map(formatPersonName);
  });
  const collabs = [authorGroup ?? {}, citation].flatMap((holder) =>
    asArray((holder as Record<string, unknown>)?.collab).map((c) => extractText(c))
  );
  const names = [...people, ...collabs].filter(Boolean);
  const hasEtal = [authorGroup ?? {}, citation].some(
    (holder) => holder && typeof holder === 'object' && 'etal' in holder
  );
  const authors = names.join(', ') + (hasEtal && names.length > 0 ? ', et al' : '');

  const text = (key: string) => extractText(citation?.[key]).replace(/\s+/g, ' ').trim();
  const title = text('article-title') || text('chapter-title') || text('data-title');
  const source = text('source');
  const publisher = [text('publisher-loc'), text('publisher-name')].filter(Boolean).join(': ');

  const fpage = text('fpage');
  const lpage = text('lpage');
  const pages = fpage ? (lpage && lpage !== fpage ? `${fpage}-${lpage}` : fpage) : text('elocation-id');
  const volume = text('volume');
  const issue = text('issue');
  let locator = text('year');
  if (volume) locator += `${locator ? ';' : ''}${volume}`;
  if (issue) locator += `(${issue})`;
  if (pages) locator += `${locator ? ':' : ''}${pages}`;

  const segments = [authors, title, source, publisher, locator]
    .map((segment) => segment.replace(/[.\s]+$/, ''))
    .filter(Boolean);
  if (segments.length === 0) return '';

  const ids = asArray(citation?.['pub-id'])
    .map((id) => {
      const idNode = id as Record<string, unknown>;
      const value = extractText(id);
      const label = PUB_ID_LABELS[String(idNode?.['_pub-id-type'] ?? '')];
      return label && value ? `${label}: ${value}` : '';
    })
    .filter(Boolean);

  return [`${segments.join('. ')}.`, ...ids].join(' ');
}

const PUB_ID_LABELS: Record<string, string> = {
  pmid: 'PMID',
  pmcid: 'PMCID',
  doi: 'doi',
};

function formatPersonName(name: unknown): string {
  const n = name as Record<string, unknown>;
  if (!n || typeof n !== 'object') return extractText(name);
  const surname = extractText(n.surname);
  if (!surname) return extractText(name);
  return [n.prefix, surname, n['given-names'], n.suffix]
    .map((part) => extractText(part))
    .filter(Boolean)
    .join(' ');
}

// ─── PMC JATS XML → access / license status ──────────────────────────────────

export interface PmcAccessInfo {
  pmcid: string;
  /** PMC's own flag (custom-meta "pmc-prop-open-access"). */
  isOpenAccess: boolean;
  /** PMC's own flag (custom-meta "pmc-prop-manuscript"): an author manuscript. */
  isAuthorManuscript: boolean;
  /** Same test get_full_text_article applies: EFetch returned body text. */
  hasFullText: boolean;
  /** Short license code from custom-meta "pmc-license-ref", e.g. "CC BY-NC-ND". */
  license?: string;
  /** Text of the <license> elements, read only when there is no license code. */
  licenseText?: string;
  copyrightStatement?: string;
}

/**
 * Read access and license status from efetch.fcgi (db=pmc) XML.
 * Replaces the PMC OA Web Service (oa.fcgi), which NCBI retired on 2026-08-25.
 */
export function parsePmcAccessXml(xml: string): PmcAccessInfo[] {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const doc = pmcParser.parse(normalizePmcXml(xml)) as any;
  const articleSet = doc?.['pmc-articleset'] ?? doc;
  const articles: unknown[] = asArray(articleSet?.article);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return articles.map((article: any): PmcAccessInfo => {
    const articleMeta = article?.front?.['article-meta'] ?? {};
    const meta = new Map<string, string>();
    for (const group of asArray(articleMeta?.['custom-meta-group'])) {
      for (const entry of asArray((group as Record<string, unknown>)?.['custom-meta'])) {
        const e = entry as Record<string, unknown>;
        meta.set(extractText(e?.['meta-name']), extractText(e?.['meta-value']));
      }
    }

    const { identifiers, full_text } = parsePmcArticle(article);
    const license = meta.get('pmc-license-ref');
    const permissions = articleMeta?.permissions;
    const copyrightStatement = cleanPmcText(extractText(permissions?.['copyright-statement']));
    // Author manuscripts and free-to-read articles often carry terms of use in
    // <license-p> but no license code.
    const licenseText = license
      ? ''
      : cleanPmcText(
          asArray(permissions?.license)
            .map((l) => extractText((l as Record<string, unknown>)?.['license-p']))
            .filter(Boolean)
            .join(' ')
        );

    return {
      pmcid: identifiers.pmcid,
      isOpenAccess: meta.get('pmc-prop-open-access') === 'yes',
      isAuthorManuscript: meta.get('pmc-prop-manuscript') === 'yes',
      hasFullText: full_text.trim() !== '',
      ...(license ? { license } : {}),
      ...(licenseText ? { licenseText } : {}),
      ...(copyrightStatement ? { copyrightStatement } : {}),
    };
  });
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Ensure a value is an array (wrap singletons; filter null/undefined). */
function asArray(val: unknown): unknown[] {
  if (val === null || val === undefined) return [];
  if (Array.isArray(val)) return val;
  return [val];
}

/**
 * Recursively extract all plain text from a parsed XML node.
 * Inline elements (italic, bold, sup, sub, etc.) are flattened to text.
 */
export function extractText(node: unknown): string {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string') return node;
  if (typeof node === 'number' || typeof node === 'boolean') return String(node);
  if (Array.isArray(node)) {
    return node.map(extractText).join(' ');
  }
  if (typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    // If there's a text node key, return it directly
    if ('#text' in obj) {
      const text = String(obj['#text']);
      // Also gather inline element text and interleave
      const inlineText = Object.entries(obj)
        .filter(([k]) => k !== '#text' && !k.startsWith('_'))
        .map(([, v]) => extractText(v))
        .join(' ');
      return inlineText ? `${text} ${inlineText}`.trim() : text;
    }
    // Otherwise concatenate all non-attribute children
    return Object.entries(obj)
      .filter(([k]) => !k.startsWith('_'))
      .map(([, v]) => extractText(v))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  return '';
}

function normalizePubmedXml(xml: string): string {
  const marked = markSuperscripts(normalizeCharacters(xml), PUBMED_INLINE_TAGS_TO_UNWRAP);
  return unwrapInlineTags(marked, PUBMED_INLINE_TAGS_TO_UNWRAP);
}

function normalizePmcXml(xml: string): string {
  const marked = markSuperscripts(normalizeCharacters(xml), PMC_INLINE_TAGS_TO_UNWRAP);
  const unwrapped = unwrapInlineTags(marked, PMC_INLINE_TAGS_TO_UNWRAP)
    // fast-xml-parser groups children by name, which would separate <th> from
    // <td> in a row that mixes them. As one name they keep their column order.
    .replace(/<th(?=[\s/>])/g, '<td')
    .replace(/<\/th\s*>/g, '</td>');
  return markBlockPositions(flattenMixedCitations(unwrapped));
}

const BIBR_XREF = '<xref\\b[^>]*\\bref-type\\s*=\\s*["\']bibr["\'][^>]*>';
const BIBR_XREF_PATTERN = new RegExp(BIBR_XREF, 'i');
// <xref ref-type="bibr"><sup>1</sup></xref>, the other nesting of a superscript citation.
const XREF_AROUND_SUP_PATTERN = new RegExp(
  `(${BIBR_XREF})\\s*<sup\\b[^>]*>([^<]*)</sup>\\s*</xref>`,
  'gi'
);
const SUPERSCRIPT_PATTERN = /<sup\b[^>]*>((?:(?!<sup\b)[\s\S])*?)<\/sup>/gi;
// "9", "−9", "2+", or "−ΔΔCt", but not the sign alone of "CD34+".
const EXPONENT_PATTERN = /^(?:[+\p{Pd}−]\s*)?\d|^[\p{Pd}−]\s*[Δ∆]/u;

/**
 * Keep superscripts readable once their tags are gone. A number written as an
 * exponent after a letter, digit, or closing parenthesis gets a caret, since
 * 10<sup>9</sup>/L would otherwise read as "109/L". Superscript reference
 * citations get brackets: HLH-94<sup>66</sup> becomes "HLH-94[66]". Other
 * superscripts, as in CD4<sup>+</sup> or <sup>18</sup>F, stay plain text.
 */
function markSuperscripts(xml: string, inlineTags: readonly string[]): string {
  const trailingInlineTags = new RegExp(`(?:</?(?:${inlineTags.join('|')})\\b[^>]*>)+$`, 'i');
  return xml
    .replace(XREF_AROUND_SUP_PATTERN, '<sup>$1$2</xref></sup>')
    .replace(/<\/sup><sup\b[^>]*>/gi, '')
    .replace(SUPERSCRIPT_PATTERN, (match: string, inner: string, offset: number, all: string) => {
      const text = inner.replace(/<[^>]*>/g, '').trim();
      const before = all.slice(Math.max(0, offset - 300), offset).replace(trailingInlineTags, '');
      if (BIBR_XREF_PATTERN.test(inner)) {
        return /^[[(]/.test(text) || /[[(]\s*$/.test(before) ? inner : `[${inner}]`;
      }
      if (!EXPONENT_PATTERN.test(text)) return inner;
      if (/[\p{L}\p{N})]$/u.test(before)) return `^${inner.trimStart()}`;
      // "10 <sup>9</sup>/L", but not "10 <sup>18</sup>F-FDG scans".
      const after = all.slice(offset + match.length, offset + match.length + 1);
      return /(?<![\d.,])10\s+$/.test(before) && !/\p{L}/u.test(after)
        ? `^${inner.trimStart()}`
        : inner;
    });
}

// fast-xml-parser groups children by name, which loses the order of, for
// example, the paragraphs and lists of a section. Each block element gets its
// position in the XML as an attribute, so that blockChildren can restore it.
const POSITION_ATTRIBUTE = 'pubmed-mcp-position';

// Block elements that JATS allows in <sec>, <body>, <abstract>, and the like.
// CDATA sections and comments are matched only so they can be skipped.
const BLOCK_START_PATTERN = new RegExp(
  '<!\\[CDATA\\[[\\s\\S]*?\\]\\]>|<!--[\\s\\S]*?-->|<(' +
    [
      'sec', 'p', 'list', 'def-list', 'boxed-text', 'disp-quote', 'fig', 'fig-group',
      'table-wrap', 'table-wrap-group', 'disp-formula', 'disp-formula-group', 'statement',
      'verse-group', 'speech', 'preformat', 'code', 'array', 'alternatives',
      'chem-struct-wrap', 'address', 'question', 'question-wrap', 'answer', 'answer-set',
      'explanation', 'related-article', 'related-object', 'fn-group', 'glossary', 'attrib',
    ].join('|') +
    ')(?=[\\s/>])',
  'g'
);

function markBlockPositions(xml: string): string {
  return xml.replace(BLOCK_START_PATTERN, (match: string, tag: string | undefined, offset: number) =>
    tag === undefined ? match : `${match} ${POSITION_ATTRIBUTE}="${offset}"`
  );
}

// <mixed-citation> and the older <citation> interleave the parts of a
// reference with its punctuation as text. fast-xml-parser keeps all the text of
// an element in one string apart from its child elements, so the punctuation
// would come out as a run such as "..;():-. ,,," before the parts. The markup
// inside these elements is removed before parsing, keeping the text in order.
const MIXED_CITATION_PATTERN =
  /<(mixed-citation|citation)((?:\s[^>]*)?)(?<!\/)>([\s\S]*?)<\/\1\s*>/g;

function flattenMixedCitations(xml: string): string {
  return xml.replace(
    MIXED_CITATION_PATTERN,
    (_match: string, tag: string, attributes: string, inner: string) =>
      `<${tag}${attributes}>${flattenCitationMarkup(inner)}</${tag}>`
  );
}

const ETAL_MARK = '';
const ETAL_PATTERN = /\s*,?\s*\s*([.,;:]?)\s*/g;

const PUB_ID_PATTERN =/<pub-id\b([^>]*)>([\s\S]*?)<\/pub-id\s*>/g;

function flattenCitationMarkup(inner: string): string {
  return (
    inner
      .replace(/<etal\b[^>]*\/>|<etal\b[^>]*>[\s\S]*?<\/etal\s*>/g, ETAL_MARK)
      // Label identifiers unless the citation already labels them ("doi: ").
      .replace(
        PUB_ID_PATTERN,
        (_match: string, attributes: string, value: string, offset: number, all: string) => {
          const type = /pub-id-type\s*=\s*["']([^"']*)["']/.exec(attributes)?.[1] ?? '';
          const label = PUB_ID_LABELS[type];
          const before = all.slice(Math.max(0, offset - 24), offset);
          if (!label || /(doi|pmid|pmcid|doi\.org\/)\s*:?\s*$/i.test(before)) {
            return ` ${value} `;
          }
          return ` ${label}: ${value} `;
        }
      )
      // Where one element ends and the next begins with nothing between them
      // (as in <surname>Smith</surname><given-names>J</given-names>), keep the
      // words apart; elsewhere the markup is removed without a trace.
      .replace(/(?:<[^>]*>)+/g, (run: string) => (/<\/[^>]*>[\s\S]*<[^/!?]/.test(run) ? ' ' : ''))
      .replace(/\s+/g, ' ')
      // Some publishers leave out the comma before <etal/> or the period after it.
      .replace(ETAL_PATTERN, (_match: string, punctuation: string) => `, et al${punctuation || '.'} `)
      .replace(/\s+([.,;:)])/g, '$1')
      .replace(/\(\s+/g, '(')
      .trim()
  );
}

/**
 * Decode numeric character references with String.fromCodePoint and replace
 * Unicode spaces with ASCII spaces. References to XML special characters become
 * the named entities that fast-xml-parser decodes, so nothing is decoded twice.
 */
function normalizeCharacters(xml: string): string {
  return xml
    .replace(
      CHARACTER_REFERENCE_PATTERN,
      (match: string, hex: string | undefined, dec: string | undefined) => {
        const digits = hex ?? dec;
        if (digits === undefined) return match; // CDATA section or comment
        const codePoint = Number.parseInt(digits, hex === undefined ? 10 : 16);
        if (codePoint > 0x10ffff) return match; // not a Unicode code point
        const char = String.fromCodePoint(codePoint);
        return XML_SPECIAL_CHARACTER_ENTITIES.get(char) ?? char;
      }
    )
    .replace(UNICODE_SPACE_PATTERN, ' ');
}

function unwrapInlineTags(xml: string, tags: readonly string[]): string {
  let normalized = xml;
  for (const tag of tags) {
    const tagPattern = new RegExp(
      `<${tag}\\b(?![^>]*\\/\\s*>)[^>]*>([\\s\\S]*?)<\\/${tag}>`,
      'gi'
    );
    let previous: string;
    do {
      previous = normalized;
      normalized = normalized.replace(tagPattern, '$1');
    } while (normalized !== previous);
  }
  return normalized;
}

export function cleanPmcText(text: string): string {
  return text
    .replace(/(^|[\s([{:;,.])\+(?:\s+\+)+(?=$|[\s)\]}:;,.])/g, '$1')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function findNodesByKey(node: unknown, key: string): unknown[] {
  if (!node || typeof node !== 'object') return [];

  if (Array.isArray(node)) {
    return node.flatMap((item) => findNodesByKey(item, key));
  }

  const obj = node as Record<string, unknown>;
  const matches = asArray(obj[key]);
  const nested = Object.entries(obj)
    .filter(([childKey]) => !childKey.startsWith('_') && childKey !== key)
    .flatMap(([, value]) => findNodesByKey(value, key));

  return [...matches, ...nested];
}
