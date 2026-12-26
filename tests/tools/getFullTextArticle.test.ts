import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NcbiClient } from '../../src/pubmed/client.js';
import { getFullTextArticle } from '../../src/tools/getFullTextArticle.js';

const mockEfetch = vi.fn();
const mockClient = { efetch: mockEfetch } as unknown as NcbiClient;

const PMC_XML = `<?xml version="1.0"?><pmc-articleset><article><front><article-meta><article-id pub-id-type="pmc">123</article-id><title-group><article-title>Available article</article-title></title-group></article-meta></front><body><sec><title>Results</title><p>Full text is available.</p></sec></body></article><article><front><article-meta><article-id pub-id-type="pmc">456</article-id><title-group><article-title>Unavailable article</article-title></title-group></article-meta></front></article></pmc-articleset>`;

/** One EFetch article; leave out `pmcid` or `text` to omit that part of the XML. */
function articleXml({ pmcid, text }: { pmcid?: string; text?: string }): string {
  const id = pmcid ? `<article-id pub-id-type="pmcid">PMC${pmcid}</article-id>` : '';
  const body = text ? `<body><p>${text}</p></body>` : '';
  return `<article><front><article-meta>${id}</article-meta></front>${body}</article>`;
}

function mockArticles(...articles: { pmcid?: string; text?: string }[]): void {
  mockEfetch.mockResolvedValue(
    `<?xml version="1.0"?><pmc-articleset>${articles.map(articleXml).join('')}</pmc-articleset>`
  );
}

const NO_TEXT = 'Full text is not available from PMC EFetch for this article.';
const NOT_RETURNED = 'PMC EFetch did not return this article.';
const UNIDENTIFIED =
  'PMC EFetch returned articles without a PMCID, so this ID could not be matched to an article.';

describe('getFullTextArticle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockEfetch.mockResolvedValue(PMC_XML);
  });

  it('returns only articles with body text and reports unavailable IDs', async () => {
    const result = await getFullTextArticle(
      { pmc_ids: ['PMC123', 'PMC456', 'PMC999'] },
      mockClient
    );

    expect(mockEfetch).toHaveBeenCalledWith(
      expect.objectContaining({ id: ['123', '456', '999'] })
    );
    expect(result.count).toBe(1);
    expect(result.articles[0].identifiers.pmcid).toBe('PMC123');
    expect(result.errors).toEqual([
      {
        pmcid: 'PMC456',
        error: 'Full text is not available from PMC EFetch for this article.',
      },
      {
        pmcid: 'PMC999',
        error: 'PMC EFetch did not return this article.',
      },
    ]);
  });

  it('returns articles and errors in the order requested, not the order of the response', async () => {
    mockArticles(
      { pmcid: '5' },
      { pmcid: '3', text: 'Three' },
      { pmcid: '1', text: 'One' },
      { pmcid: '4', text: 'Four' }
    );
    const result = await getFullTextArticle(
      { pmc_ids: ['PMC4', 'PMC2', 'pmc1', 'PMC5', '3'] },
      mockClient
    );

    expect(result.articles.map((a) => [a.identifiers.pmcid, a.full_text])).toEqual([
      ['PMC4', 'Four'],
      ['PMC1', 'One'],
      ['PMC3', 'Three'],
    ]);
    expect(result.errors).toEqual([
      { pmcid: 'PMC2', error: NOT_RETURNED },
      { pmcid: 'PMC5', error: NO_TEXT },
    ]);
    expect(result.count).toBe(3);
  });

  it('returns an article once when its ID is repeated or has leading zeros', async () => {
    mockArticles({ pmcid: '12', text: 'Twelve' });
    const result = await getFullTextArticle({ pmc_ids: ['PMC0012', '12', 'PMC12'] }, mockClient);

    expect(result.articles.map((a) => a.identifiers.pmcid)).toEqual(['PMC12']);
    expect(result.errors).toEqual([]);
  });

  it('fills in a missing PMCID when only one requested ID is left', async () => {
    mockArticles({ text: 'Unlabelled' }, { pmcid: '1', text: 'One' });
    const result = await getFullTextArticle({ pmc_ids: ['PMC1', 'PMC2'] }, mockClient);

    expect(result.articles.map((a) => [a.identifiers.pmcid, a.full_text])).toEqual([
      ['PMC1', 'One'],
      ['PMC2', 'Unlabelled'],
    ]);
    expect(result.errors).toEqual([]);
  });

  it('names the right ID when the article without a PMCID has no text', async () => {
    mockArticles({}, { pmcid: '1', text: 'One' });
    const result = await getFullTextArticle({ pmc_ids: ['PMC1', 'PMC2'] }, mockClient);

    expect(result.articles.map((a) => a.identifiers.pmcid)).toEqual(['PMC1']);
    expect(result.errors).toEqual([{ pmcid: 'PMC2', error: NO_TEXT }]);
  });

  it('does not guess a missing PMCID when several requested IDs are left', async () => {
    mockArticles({ text: 'Unlabelled' }, { pmcid: '1', text: 'One' });
    const result = await getFullTextArticle({ pmc_ids: ['PMC2', 'PMC3', 'PMC1'] }, mockClient);

    expect(result.articles.map((a) => [a.identifiers.pmcid, a.full_text])).toEqual([
      ['PMC1', 'One'],
      ['', 'Unlabelled'],
    ]);
    expect(result.errors).toEqual([
      { pmcid: 'PMC2', error: UNIDENTIFIED },
      { pmcid: 'PMC3', error: UNIDENTIFIED },
    ]);
  });
});
