/**
 * Unit tests for the get_article_metadata tool handler.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NcbiClient } from '../../src/pubmed/client.js';
import { formatCitationText, getArticleMetadata } from '../../src/tools/getArticleMetadata.js';
import { IMPORTANT_LEGAL_NOTICE, type ParsedPubmedArticle } from '../../src/pubmed/types.js';

const mockEfetch = vi.fn();
const mockClient = { efetch: mockEfetch } as unknown as NcbiClient;

// Minimal PubMed XML with one article
const SAMPLE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<PubmedArticleSet>
  <PubmedArticle>
    <MedlineCitation Status="MEDLINE" Owner="NLM">
      <PMID Version="1">33526711</PMID>
      <Article PubModel="Print-Electronic">
        <Journal>
          <JournalIssue CitedMedium="Internet">
            <Volume>592</Volume>
            <Issue>7853</Issue>
            <PubDate>
              <Year>2021</Year>
              <Month>Apr</Month>
              <Day>01</Day>
            </PubDate>
          </JournalIssue>
          <Title>Nature</Title>
          <ISOAbbreviation>Nature</ISOAbbreviation>
        </Journal>
        <ArticleTitle>Highly accurate protein structure prediction with AlphaFold</ArticleTitle>
        <Pagination>
          <MedlinePgn>583-589</MedlinePgn>
        </Pagination>
        <Abstract>
          <AbstractText>Proteins are essential molecules of life.</AbstractText>
        </Abstract>
        <AuthorList CompleteYN="Y">
          <Author ValidYN="Y">
            <LastName>Jumper</LastName>
            <ForeName>John</ForeName>
            <Initials>J</Initials>
            <AffiliationInfo>
              <Affiliation>DeepMind, London, UK</Affiliation>
            </AffiliationInfo>
          </Author>
          <Author ValidYN="Y">
            <LastName>Evans</LastName>
            <ForeName>Richard</ForeName>
            <Initials>R</Initials>
          </Author>
        </AuthorList>
        <Language>eng</Language>
        <PublicationTypeList>
          <PublicationType UI="D016428">Journal Article</PublicationType>
          <PublicationType UI="D013485">Research Support, Non-U.S. Gov't</PublicationType>
        </PublicationTypeList>
      </Article>
      <KeywordList Owner="NOTNLM">
        <Keyword MajorTopicYN="N">Protein folding</Keyword>
        <Keyword MajorTopicYN="N">Deep learning</Keyword>
      </KeywordList>
    </MedlineCitation>
    <PubmedData>
      <ArticleIdList>
        <ArticleId IdType="pubmed">33526711</ArticleId>
        <ArticleId IdType="doi">10.1038/s41586-021-03819-2</ArticleId>
        <ArticleId IdType="pmc">PMC8371605</ArticleId>
      </ArticleIdList>
    </PubmedData>
  </PubmedArticle>
</PubmedArticleSet>`;

describe('getArticleMetadata', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockEfetch.mockResolvedValue(SAMPLE_XML);
  });

  it('returns article count and legal notice', async () => {
    const result = await getArticleMetadata({ pmids: ['33526711'] }, mockClient);

    expect(result.count).toBe(1);
    expect(result.important_legal_notice).toBe(IMPORTANT_LEGAL_NOTICE);
    expect(result.articles).toHaveLength(1);
  });

  it('parses article title and abstract', async () => {
    const result = await getArticleMetadata({ pmids: ['33526711'] }, mockClient);
    const article = result.articles[0];

    expect(article.title).toContain('AlphaFold');
    expect(article.abstract).toContain('Proteins are essential');
  });

  it('parses identifiers including PMCID and DOI', async () => {
    const result = await getArticleMetadata({ pmids: ['33526711'] }, mockClient);
    const { identifiers } = result.articles[0];

    expect(identifiers.pmid).toBe('33526711');
    expect(identifiers.doi).toBe('10.1038/s41586-021-03819-2');
    expect(identifiers.pmcid).toBe('PMC8371605');
  });

  it('parses authors with affiliations', async () => {
    const result = await getArticleMetadata(
      { pmids: ['33526711'], include_affiliations: true },
      mockClient
    );
    const { authors } = result.articles[0];

    expect(authors).toHaveLength(2);
    expect(authors[0].last_name).toBe('Jumper');
    expect(authors[0].fore_name).toBe('John');
    expect(authors[0].affiliations).toContain('DeepMind, London, UK');
    expect(authors[1].last_name).toBe('Evans');
    // Second author has no affiliation
    expect(authors[1].affiliations).toBeUndefined();
  });

  it('reports the author count', async () => {
    const result = await getArticleMetadata({ pmids: ['33526711'] }, mockClient);
    expect(result.articles[0].author_count).toBe(2);
  });

  describe('author options', () => {
    const lastNames = (authors: { last_name: string }[]) => authors.map((a) => a.last_name);

    beforeEach(() => {
      mockEfetch.mockResolvedValue(
        SAMPLE_XML.replace(
          '</AuthorList>',
          `<Author><LastName>Kohli</LastName><ForeName>Pushmeet</ForeName><Initials>P</Initials>
             <AffiliationInfo><Affiliation>DeepMind, London, UK</Affiliation></AffiliationInfo>
           </Author></AuthorList>`
        )
      );
    });

    it('returns every author without affiliations by default', async () => {
      const { articles } = await getArticleMetadata({ pmids: ['1'] }, mockClient);
      expect(lastNames(articles[0].authors)).toEqual(['Jumper', 'Evans', 'Kohli']);
      expect(JSON.stringify(articles[0].authors)).not.toContain('DeepMind');
    });

    it('includes affiliations when include_affiliations is true', async () => {
      const { articles } = await getArticleMetadata(
        { pmids: ['1'], include_affiliations: true },
        mockClient
      );
      expect(articles[0].authors[0].affiliations).toEqual(['DeepMind, London, UK']);
      expect(articles[0].authors[2].affiliations).toEqual(['DeepMind, London, UK']);
    });

    it('keeps the collective name of a group author without its affiliations', async () => {
      mockEfetch.mockResolvedValue(
        SAMPLE_XML.replace(
          '</AuthorList>',
          `<Author><CollectiveName>AlphaFold Study Group</CollectiveName>
             <AffiliationInfo><Affiliation>Somewhere</Affiliation></AffiliationInfo>
           </Author></AuthorList>`
        )
      );
      const { articles } = await getArticleMetadata({ pmids: ['1'], authors: 'first_last' }, mockClient);
      expect(articles[0].authors[1]).toEqual({
        last_name: '',
        fore_name: '',
        initials: '',
        collective_name: 'AlphaFold Study Group',
      });
    });

    it('returns the first and last author for first_last', async () => {
      const { articles } = await getArticleMetadata({ pmids: ['1'], authors: 'first_last' }, mockClient);
      expect(lastNames(articles[0].authors)).toEqual(['Jumper', 'Kohli']);
      expect(articles[0].author_count).toBe(3);
    });

    it('returns a single author once for first_last', async () => {
      mockEfetch.mockResolvedValue(SAMPLE_XML.replace(/<Author ValidYN="Y">\s*<LastName>Evans[\s\S]*?<\/Author>/, ''));
      const { articles } = await getArticleMetadata({ pmids: ['1'], authors: 'first_last' }, mockClient);
      expect(lastNames(articles[0].authors)).toEqual(['Jumper']);
      expect(articles[0].author_count).toBe(1);
    });

    it('returns only the first author for first', async () => {
      const { articles } = await getArticleMetadata({ pmids: ['1'], authors: 'first' }, mockClient);
      expect(lastNames(articles[0].authors)).toEqual(['Jumper']);
      expect(articles[0].author_count).toBe(3);
    });

    it('returns no authors for none but keeps the count', async () => {
      const { articles } = await getArticleMetadata({ pmids: ['1'], authors: 'none' }, mockClient);
      expect(articles[0].authors).toEqual([]);
      expect(articles[0].author_count).toBe(3);
    });

    it('leaves out affiliations by default', async () => {
      const { articles } = await getArticleMetadata({ pmids: ['1'] }, mockClient);
      expect(articles[0].authors).toHaveLength(3);
      expect(articles[0].authors[0]).toEqual({ last_name: 'Jumper', fore_name: 'John', initials: 'J' });
    });

    it('combines authors and include_affiliations', async () => {
      const { articles } = await getArticleMetadata(
        { pmids: ['1'], authors: 'first_last', include_affiliations: true },
        mockClient
      );
      expect(articles[0].authors).toEqual([
        { last_name: 'Jumper', fore_name: 'John', initials: 'J', affiliations: ['DeepMind, London, UK'] },
        { last_name: 'Kohli', fore_name: 'Pushmeet', initials: 'P', affiliations: ['DeepMind, London, UK'] },
      ]);
    });
  });

  it('parses journal, volume, issue, and pages', async () => {
    const result = await getArticleMetadata({ pmids: ['33526711'] }, mockClient);
    const article = result.articles[0];

    expect(article.journal.title).toBe('Nature');
    expect(article.journal.iso_abbreviation).toBe('Nature');
    expect(article.citation.volume).toBe('592');
    expect(article.citation.issue).toBe('7853');
    expect(article.citation.pages).toBe('583-589');
  });

  it('parses publication date', async () => {
    const result = await getArticleMetadata({ pmids: ['33526711'] }, mockClient);
    const { publication_date } = result.articles[0];

    expect(publication_date.year).toBe('2021');
    expect(publication_date.month).toBe('Apr');
    expect(publication_date.day).toBe('1'); // parser converts leading-zero numeric "01" → 1 → "1"
  });

  it('parses keywords', async () => {
    const result = await getArticleMetadata({ pmids: ['33526711'] }, mockClient);
    expect(result.articles[0].keywords).toContain('Protein folding');
    expect(result.articles[0].keywords).toContain('Deep learning');
  });

  it('parses article types', async () => {
    const result = await getArticleMetadata({ pmids: ['33526711'] }, mockClient);
    expect(result.articles[0].article_types).toContain('Journal Article');
  });

  it('calls efetch with correct params', async () => {
    await getArticleMetadata({ pmids: ['111', '222'] }, mockClient);

    expect(mockEfetch).toHaveBeenCalledWith({
      db: 'pubmed',
      id: ['111', '222'],
      retmode: 'xml',
      rettype: 'abstract',
    });
  });
});

describe('citation_text', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockEfetch.mockResolvedValue(SAMPLE_XML);
  });

  it('builds a one-line reference from the parsed fields', async () => {
    const { articles } = await getArticleMetadata({ pmids: ['33526711'] }, mockClient);
    expect(articles[0].citation_text).toBe(
      'Jumper J, et al. Nature. 2021;592(7853):583-589. PMID: 33526711. doi:10.1038/s41586-021-03819-2'
    );
  });

  it('takes the first author from the full list whatever the authors option', async () => {
    const { articles } = await getArticleMetadata(
      { pmids: ['33526711'], authors: 'none' },
      mockClient
    );
    expect(articles[0].authors).toEqual([]);
    expect(articles[0].citation_text).toMatch(/^Jumper J, et al\. Nature\./);
  });

  const base: ParsedPubmedArticle = {
    identifiers: { pmid: '123' },
    title: 'T',
    abstract: '',
    journal: { title: 'The Journal of Things.', iso_abbreviation: 'J Things' },
    authors: [{ last_name: 'Smith', fore_name: 'Ann', initials: 'A' }],
    author_count: 1,
    publication_date: { year: '2020' },
    keywords: [],
    mesh_terms: [],
    article_types: [],
    language: 'eng',
    citation: { volume: '12', issue: '3', pages: '45-67' },
  };

  it('leaves out "et al" for a single author and the DOI when there is none', () => {
    expect(formatCitationText(base)).toBe('Smith A. J Things. 2020;12(3):45-67. PMID: 123');
  });

  it('leaves out missing volume, issue, and pages', () => {
    expect(formatCitationText({ ...base, citation: {} })).toBe('Smith A. J Things. 2020. PMID: 123');
    expect(formatCitationText({ ...base, citation: { volume: '12' } })).toBe(
      'Smith A. J Things. 2020;12. PMID: 123'
    );
    expect(formatCitationText({ ...base, citation: { issue: '3', pages: 'e1' } })).toBe(
      'Smith A. J Things. 2020;(3):e1. PMID: 123'
    );
  });

  it('uses a group author name and falls back to the journal title', () => {
    const article: ParsedPubmedArticle = {
      ...base,
      journal: { title: 'The Journal of Things.', iso_abbreviation: '' },
      authors: [{ last_name: '', fore_name: '', initials: '', collective_name: 'ABC Study Group' }],
      author_count: 3,
      identifiers: { pmid: '123', doi: '10.1/x' },
    };
    expect(formatCitationText(article)).toBe(
      'ABC Study Group, et al. The Journal of Things. 2020;12(3):45-67. PMID: 123. doi:10.1/x'
    );
  });

  it('starts with the journal when there are no authors', () => {
    expect(formatCitationText({ ...base, authors: [], author_count: 0 })).toBe(
      'J Things. 2020;12(3):45-67. PMID: 123'
    );
  });
});
