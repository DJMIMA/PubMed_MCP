/**
 * Unit tests for XML parsing utilities.
 */

import { describe, it, expect } from 'vitest';
import {
  extractText,
  parsePubmedEfetchXml,
  parsePmcEfetchXml,
  parsePmcAccessXml,
} from '../../src/utils/xml.js';

// Code points above U+FFFF. String.fromCharCode, which fast-xml-parser's
// htmlEntities option uses, would turn each into an unrelated BMP character.
const MATH_ITALIC_ALPHA = String.fromCodePoint(0x1d6fc);
const MATH_ITALIC_BETA = String.fromCodePoint(0x1d6fd);

describe('extractText', () => {
  it('returns a string as-is', () => {
    expect(extractText('hello world')).toBe('hello world');
  });

  it('converts a number to string', () => {
    expect(extractText(42)).toBe('42');
  });

  it('returns empty string for null/undefined', () => {
    expect(extractText(null)).toBe('');
    expect(extractText(undefined)).toBe('');
  });

  it('extracts #text from an object node', () => {
    const node = { '#text': 'article title', _someAttr: 'ignored' };
    expect(extractText(node)).toBe('article title');
  });

  it('concatenates text from nested objects', () => {
    const node = { italic: 'important', '#text': 'some ' };
    const result = extractText(node);
    expect(result).toContain('some');
    expect(result).toContain('important');
  });

  it('handles arrays by joining', () => {
    expect(extractText(['foo', 'bar'])).toBe('foo bar');
  });
});

describe('parsePubmedEfetchXml', () => {
  const MINIMAL_XML = `<?xml version="1.0"?>
<PubmedArticleSet>
  <PubmedArticle>
    <MedlineCitation Status="MEDLINE" Owner="NLM">
      <PMID Version="1">99999</PMID>
      <Article PubModel="Print">
        <Journal>
          <JournalIssue CitedMedium="Print">
            <Volume>10</Volume>
            <PubDate><Year>2023</Year></PubDate>
          </JournalIssue>
          <Title>Test Journal</Title>
          <ISOAbbreviation>Test J</ISOAbbreviation>
        </Journal>
        <ArticleTitle>A test article title</ArticleTitle>
        <Abstract>
          <AbstractText>This is the abstract.</AbstractText>
        </Abstract>
        <AuthorList CompleteYN="Y">
          <Author ValidYN="Y">
            <LastName>Doe</LastName>
            <ForeName>Jane</ForeName>
            <Initials>J</Initials>
          </Author>
        </AuthorList>
        <Language>eng</Language>
        <PublicationTypeList>
          <PublicationType UI="D016428">Journal Article</PublicationType>
        </PublicationTypeList>
      </Article>
    </MedlineCitation>
    <PubmedData>
      <ArticleIdList>
        <ArticleId IdType="pubmed">99999</ArticleId>
        <ArticleId IdType="doi">10.1234/test.99999</ArticleId>
      </ArticleIdList>
    </PubmedData>
  </PubmedArticle>
</PubmedArticleSet>`;

  it('parses PMID from article', () => {
    const articles = parsePubmedEfetchXml(MINIMAL_XML);
    expect(articles).toHaveLength(1);
    expect(articles[0].identifiers.pmid).toBe('99999');
  });

  it('parses DOI from ArticleIdList', () => {
    const articles = parsePubmedEfetchXml(MINIMAL_XML);
    expect(articles[0].identifiers.doi).toBe('10.1234/test.99999');
  });

  it('parses article title', () => {
    const articles = parsePubmedEfetchXml(MINIMAL_XML);
    expect(articles[0].title).toBe('A test article title');
  });

  it('parses abstract text', () => {
    const articles = parsePubmedEfetchXml(MINIMAL_XML);
    expect(articles[0].abstract).toContain('This is the abstract.');
  });

  it('preserves inline formatting text in title and abstract order', () => {
    const xml = MINIMAL_XML
      .replace(
        '<ArticleTitle>A test article title</ArticleTitle>',
        '<ArticleTitle>Effect of <i>TP53</i> on cancer</ArticleTitle>'
      )
      .replace(
        '<AbstractText>This is the abstract.</AbstractText>',
        '<AbstractText>We found <b>strong</b> evidence for H<sub>2</sub>O.</AbstractText>'
      );

    const articles = parsePubmedEfetchXml(xml);

    expect(articles[0].title).toBe('Effect of TP53 on cancer');
    expect(articles[0].abstract).toBe('We found strong evidence for H2O.');
  });

  // fast-xml-parser 4 parsed "e" followed by digits as a number and returned NaN.
  it('keeps electronic locators such as e2000673 as text', () => {
    const xml = MINIMAL_XML
      .replace(
        '</ArticleTitle>',
        '</ArticleTitle>\n        <Pagination><MedlinePgn>e2000673</MedlinePgn></Pagination>'
      )
      .replace(
        '</ArticleIdList>',
        '  <ArticleId IdType="pii">e3760</ArticleId>\n      </ArticleIdList>'
      );

    const articles = parsePubmedEfetchXml(xml);

    expect(articles[0].citation.pages).toBe('e2000673');
    expect(articles[0].identifiers.pii).toBe('e3760');
  });

  it('parses author information', () => {
    const articles = parsePubmedEfetchXml(MINIMAL_XML);
    const author = articles[0].authors[0];
    expect(author.last_name).toBe('Doe');
    expect(author.fore_name).toBe('Jane');
    expect(author.initials).toBe('J');
  });

  it('parses journal information', () => {
    const articles = parsePubmedEfetchXml(MINIMAL_XML);
    expect(articles[0].journal.title).toBe('Test Journal');
    expect(articles[0].journal.iso_abbreviation).toBe('Test J');
  });

  it('parses publication year', () => {
    const articles = parsePubmedEfetchXml(MINIMAL_XML);
    expect(articles[0].publication_date.year).toBe('2023');
  });

  it('returns empty array for empty article set', () => {
    const xml = '<?xml version="1.0"?><PubmedArticleSet></PubmedArticleSet>';
    const articles = parsePubmedEfetchXml(xml);
    expect(articles).toHaveLength(0);
  });

  it('handles structured abstract with labels', () => {
    const xml = `<?xml version="1.0"?>
<PubmedArticleSet>
  <PubmedArticle>
    <MedlineCitation Status="MEDLINE" Owner="NLM">
      <PMID Version="1">11111</PMID>
      <Article PubModel="Print">
        <Journal>
          <JournalIssue CitedMedium="Print">
            <PubDate><Year>2022</Year></PubDate>
          </JournalIssue>
          <Title>J</Title>
          <ISOAbbreviation>J</ISOAbbreviation>
        </Journal>
        <ArticleTitle>Structured abstract test</ArticleTitle>
        <Abstract>
          <AbstractText Label="BACKGROUND" NlmCategory="BACKGROUND">Background text here.</AbstractText>
          <AbstractText Label="METHODS" NlmCategory="METHODS">Methods text here.</AbstractText>
        </Abstract>
        <AuthorList CompleteYN="Y"/>
        <Language>eng</Language>
        <PublicationTypeList>
          <PublicationType UI="D016428">Journal Article</PublicationType>
        </PublicationTypeList>
      </Article>
    </MedlineCitation>
    <PubmedData>
      <ArticleIdList>
        <ArticleId IdType="pubmed">11111</ArticleId>
      </ArticleIdList>
    </PubmedData>
  </PubmedArticle>
</PubmedArticleSet>`;

    const articles = parsePubmedEfetchXml(xml);
    expect(articles[0].abstract).toContain('BACKGROUND: Background text here.');
    expect(articles[0].abstract).toContain('METHODS: Methods text here.');
  });

  it('decodes decimal, hexadecimal, and non-BMP numeric character references', () => {
    const xml = MINIMAL_XML
      .replace(
        '<ArticleTitle>A test article title</ArticleTitle>',
        '<ArticleTitle>Outcomes in patients aged &#x2265;70&#xa0;years with <i>TP53</i>-mutated MDS</ArticleTitle>'
      )
      .replace(
        '<AbstractText>This is the abstract.</AbstractText>',
        '<AbstractText>Hemoglobin was &#8805;10&#x2009;g/dL; Cox &#x1d6fd; was 0.42 and Cronbach &#120572; was 0.91.</AbstractText>'
      )
      .replace('<LastName>Doe</LastName>', '<LastName>M&#xfc;ller</LastName>')
      .replace('<ForeName>Jane</ForeName>', '<ForeName>Jos&#233;</ForeName>')
      .replace(
        '<Initials>J</Initials>',
        '<Initials>J</Initials><AffiliationInfo><Affiliation>H&#xf4;pital Saint-Louis, Universit&#xe9; Paris Cit&#xe9;, Paris, France.</Affiliation></AffiliationInfo>'
      );

    const [article] = parsePubmedEfetchXml(xml);

    expect(article.title).toBe('Outcomes in patients aged ≥70 years with TP53-mutated MDS');
    expect(article.abstract).toBe(
      `Hemoglobin was ≥10 g/dL; Cox ${MATH_ITALIC_BETA} was 0.42 and Cronbach ${MATH_ITALIC_ALPHA} was 0.91.`
    );
    expect(article.authors[0]).toEqual({
      last_name: 'Müller',
      fore_name: 'José',
      initials: 'J',
      affiliations: ['Hôpital Saint-Louis, Université Paris Cité, Paris, France.'],
    });
  });

  it('decodes XML entities once and keeps escaped references literal', () => {
    const xml = MINIMAL_XML
      .replace(
        '<ArticleTitle>A test article title</ArticleTitle>',
        '<ArticleTitle>Clonal hematopoiesis &amp; MDS: VAF &lt;2% vs &gt;10%</ArticleTitle>'
      )
      .replace(
        '<AbstractText>This is the abstract.</AbstractText>',
        '<AbstractText Label="PATIENTS &amp; METHODS">Escaped text stays escaped: &amp;amp;, &amp;lt;i&amp;gt;, &amp;#x2265;, &#38;amp; and &#38;#x2265;.</AbstractText>'
      )
      .replace(
        '<ArticleId IdType="doi">10.1234/test.99999</ArticleId>',
        '<ArticleId IdType="doi">10.1002/(SICI)1097-0142(19990101)85:1&lt;1::AID-CNCR1&gt;3.0.CO;2-Q</ArticleId>'
      );

    const [article] = parsePubmedEfetchXml(xml);

    expect(article.title).toBe('Clonal hematopoiesis & MDS: VAF <2% vs >10%');
    expect(article.abstract).toBe(
      'PATIENTS & METHODS: Escaped text stays escaped: &amp;, &lt;i&gt;, &#x2265;, &amp; and &#x2265;.'
    );
    expect(article.doi).toBe('10.1002/(SICI)1097-0142(19990101)85:1<1::AID-CNCR1>3.0.CO;2-Q');
  });

  it('parses a collective (group) author', () => {
    const xml = MINIMAL_XML.replace(
      '</AuthorList>',
      '<Author><CollectiveName>MDS Study Group</CollectiveName></Author></AuthorList>'
    );

    const [article] = parsePubmedEfetchXml(xml);

    expect(article.author_count).toBe(2);
    expect(article.authors[1]).toEqual({
      last_name: '',
      fore_name: '',
      initials: '',
      collective_name: 'MDS Study Group',
    });
    expect(article.authors[0].collective_name).toBeUndefined();
  });

  it('turns NBSP and thin spaces into plain spaces and trims them at the edges', () => {
    const xml = MINIMAL_XML.replace(
      '<Initials>J</Initials>',
      '<Initials>J</Initials><AffiliationInfo><Affiliation>&#xa0;Department of Hematology,&#x2009;Kyoto&#x202f;University&#xa0;</Affiliation></AffiliationInfo>'
    );

    const [article] = parsePubmedEfetchXml(xml);

    expect(article.authors[0].affiliations).toEqual(['Department of Hematology, Kyoto University']);
  });
});

describe('parsePubmedEfetchXml book records', () => {
  const BOOK_XML = `<?xml version="1.0"?>
  <PubmedArticleSet>
    <PubmedBookArticle>
      <BookDocument>
        <PMID Version="1">20301572</PMID>
        <ArticleIdList><ArticleId IdType="bookaccession">NBK1398</ArticleId></ArticleIdList>
        <Book>
          <Publisher>
            <PublisherName>University of Washington, Seattle</PublisherName>
            <PublisherLocation>Seattle (WA)</PublisherLocation>
          </Publisher>
          <BookTitle book="gene">GeneReviews<sup>&#xae;</sup></BookTitle>
          <PubDate><Year>1993</Year></PubDate>
          <BeginningDate><Year>1993</Year></BeginningDate>
          <EndingDate><Year>2026</Year></EndingDate>
          <AuthorList Type="editors" CompleteYN="Y">
            <Author ValidYN="Y"><LastName>Adam</LastName><ForeName>Margaret P</ForeName><Initials>MP</Initials></Author>
            <Author ValidYN="Y"><LastName>Feldman</LastName><ForeName>Jerry</ForeName><Initials>J</Initials></Author>
          </AuthorList>
        </Book>
        <ArticleTitle book="gene" part="bloom">Bloom Syndrome</ArticleTitle>
        <Language>eng</Language>
        <AuthorList Type="authors" CompleteYN="Y">
          <Author ValidYN="Y"><LastName>Langer</LastName><ForeName>Katherine</ForeName><Initials>K</Initials>
            <AffiliationInfo><Affiliation>Weill Cornell Medicine</Affiliation></AffiliationInfo></Author>
          <Author ValidYN="Y"><LastName>Cunniff</LastName><ForeName>Christopher M</ForeName><Initials>CM</Initials></Author>
          <Author ValidYN="Y"><LastName>Kucine</LastName><ForeName>Nicole</ForeName><Initials>N</Initials></Author>
        </AuthorList>
        <PublicationType UI="D016454">Review</PublicationType>
        <Abstract>
          <AbstractText Label="CLINICAL CHARACTERISTICS">Bloom syndrome is characterized by growth deficiency.</AbstractText>
          <AbstractText Label="DIAGNOSIS/TESTING">Biallelic BLM variants.</AbstractText>
        </Abstract>
        <KeywordList Owner="NLM"><Keyword MajorTopicYN="N">BLM</Keyword></KeywordList>
      </BookDocument>
      <PubmedBookData>
        <ArticleIdList><ArticleId IdType="pubmed">20301572</ArticleId></ArticleIdList>
      </PubmedBookData>
    </PubmedBookArticle>
  </PubmedArticleSet>`;

  it('parses a book chapter (PubmedBookArticle)', () => {
    const [article] = parsePubmedEfetchXml(BOOK_XML);

    expect(article.identifiers).toEqual({ pmid: '20301572' });
    expect(article.title).toBe('Bloom Syndrome');
    expect(article.abstract).toBe(
      'CLINICAL CHARACTERISTICS: Bloom syndrome is characterized by growth deficiency.\n' +
        'DIAGNOSIS/TESTING: Biallelic BLM variants.'
    );
    expect(article.journal).toEqual({ title: '', iso_abbreviation: '' });
    expect(article.citation).toEqual({});
    expect(article.authors.map((a) => a.last_name)).toEqual(['Langer', 'Cunniff', 'Kucine']);
    expect(article.authors[0].affiliations).toEqual(['Weill Cornell Medicine']);
    expect(article.author_count).toBe(3);
    expect(article.publication_date).toEqual({ year: '1993' });
    expect(article.article_types).toEqual(['Review']);
    expect(article.keywords).toEqual(['BLM']);
    expect(article.language).toBe('eng');
    expect(article.book).toEqual({
      title: 'GeneReviews®',
      publisher: 'University of Washington, Seattle',
      publisher_location: 'Seattle (WA)',
      date_range: '1993-2026',
      accession: 'NBK1398',
      editors: [
        { last_name: 'Adam', fore_name: 'Margaret P', initials: 'MP' },
        { last_name: 'Feldman', fore_name: 'Jerry', initials: 'J' },
      ],
    });
  });

  it('parses journal articles and book records from one response', () => {
    const journalArticle = `<PubmedArticle><MedlineCitation><PMID>1</PMID><Article>` +
      `<ArticleTitle>Journal</ArticleTitle></Article></MedlineCitation></PubmedArticle>`;
    const xml = BOOK_XML.replace('<PubmedBookArticle>', `${journalArticle}<PubmedBookArticle>`);

    const articles = parsePubmedEfetchXml(xml);

    expect(articles.map((a) => a.identifiers.pmid).sort()).toEqual(['1', '20301572']);
    expect(articles.find((a) => a.identifiers.pmid === '1')?.book).toBeUndefined();
  });

  it('uses the book title and book authors for a whole book', () => {
    const xml = BOOK_XML.replace(/<ArticleTitle[\s\S]*?<\/ArticleTitle>/, '')
      .replace(/<AuthorList Type="authors"[\s\S]*?<\/AuthorList>/, '')
      .replace(
        '<AuthorList Type="editors"',
        '<AuthorList Type="authors"><Author><LastName>Roe</LastName><Initials>R</Initials></Author></AuthorList><AuthorList Type="editors"'
      )
      .replace(/<BeginningDate>[\s\S]*?<\/EndingDate>/, '');

    const [article] = parsePubmedEfetchXml(xml);

    expect(article.title).toBe('GeneReviews®');
    expect(article.authors.map((a) => a.last_name)).toEqual(['Roe']);
    expect(article.book?.editors).toHaveLength(2);
    expect(article.book?.date_range).toBeUndefined();
  });
});

describe('parsePmcEfetchXml', () => {
  const MINIMAL_PMC_XML = `<?xml version="1.0"?>
<!DOCTYPE pmc-articleset PUBLIC "-//NLM//DTD NCBI Article Set//EN" "">
<pmc-articleset>
  <article article-type="research-article">
    <front>
      <article-meta>
        <article-id pub-id-type="pmcid">9583675</article-id>
        <article-id pub-id-type="pmid">36275749</article-id>
        <article-id pub-id-type="doi">10.3389/fimmu.2022.960920</article-id>
        <title-group>
          <article-title>A PMC test article</article-title>
        </title-group>
        <abstract>
          <p>This is a simple abstract.</p>
        </abstract>
      </article-meta>
    </front>
    <body>
      <sec id="s1">
        <title>Introduction</title>
        <p>The introduction paragraph goes here.</p>
      </sec>
      <sec id="s2">
        <title>Methods</title>
        <p>Methods are described here.</p>
      </sec>
    </body>
  </article>
</pmc-articleset>`;

  it('parses PMCID with PMC prefix', () => {
    const articles = parsePmcEfetchXml(MINIMAL_PMC_XML);
    expect(articles).toHaveLength(1);
    expect(articles[0].identifiers.pmcid).toBe('PMC9583675');
  });

  it('parses PMID', () => {
    const articles = parsePmcEfetchXml(MINIMAL_PMC_XML);
    expect(articles[0].identifiers.pmid).toBe('36275749');
  });

  it('parses DOI', () => {
    const articles = parsePmcEfetchXml(MINIMAL_PMC_XML);
    expect(articles[0].doi).toBe('10.3389/fimmu.2022.960920');
  });

  it('parses article title', () => {
    const articles = parsePmcEfetchXml(MINIMAL_PMC_XML);
    expect(articles[0].title).toBe('A PMC test article');
  });

  it('parses abstract', () => {
    const articles = parsePmcEfetchXml(MINIMAL_PMC_XML);
    expect(articles[0].abstract).toContain('simple abstract');
  });

  it('includes section titles in full_text', () => {
    const articles = parsePmcEfetchXml(MINIMAL_PMC_XML);
    expect(articles[0].full_text).toContain('Introduction');
    expect(articles[0].full_text).toContain('Methods');
  });

  it('includes paragraph text in full_text', () => {
    const articles = parsePmcEfetchXml(MINIMAL_PMC_XML);
    expect(articles[0].full_text).toContain('introduction paragraph');
    expect(articles[0].full_text).toContain('Methods are described');
  });

  it('keeps inline xref text in citation markers', () => {
    const xml = `<?xml version="1.0"?>
<pmc-articleset>
  <article>
    <front>
      <article-meta>
        <article-id pub-id-type="pmcid">123</article-id>
        <title-group>
          <article-title>Inline citation test</article-title>
        </title-group>
      </article-meta>
    </front>
    <body>
      <sec>
        <title>Introduction</title>
        <p>Cells persist into adulthood (<xref ref-type="bibr" rid="B3">3</xref>-<xref ref-type="bibr" rid="B7">7</xref>).</p>
      </sec>
    </body>
  </article>
</pmc-articleset>`;

    const articles = parsePmcEfetchXml(xml);
    expect(articles[0].full_text).toContain('(3-7)');
  });

  it('keeps inline plus markers in place and removes repeated stray plus tokens', () => {
    const xml = `<?xml version="1.0"?>
<pmc-articleset>
  <article>
    <front>
      <article-meta>
        <article-id pub-id-type="pmcid">456</article-id>
        <title-group>
          <article-title>Public Vd2<sup>+</sup>gd clones <sup>+</sup> <sup>+</sup></article-title>
        </title-group>
        <abstract>
          <p>Background: Vd2<sup>+</sup> cells expand. <sup>+</sup> <sup>+</sup> Methods: We tested clones.</p>
        </abstract>
      </article-meta>
    </front>
    <body>
      <sec>
        <title>Results</title>
        <p>Vd2<sup>+</sup> cells remained detectable.</p>
      </sec>
    </body>
  </article>
</pmc-articleset>`;

    const articles = parsePmcEfetchXml(xml);
    expect(articles[0].title).toBe('Public Vd2+gd clones');
    expect(articles[0].abstract).toContain('Vd2+ cells expand.');
    expect(articles[0].abstract).not.toContain('+ +');
    expect(articles[0].full_text).toContain('Vd2+ cells remained detectable.');
  });

  it('does not corrupt Frontiers-style XML with self-closing uri tags', () => {
    const xml = `<?xml version="1.0"?>
<pmc-articleset>
  <article>
    <front>
      <article-meta>
        <article-id pub-id-type="pmcid">10808317</article-id>
        <article-id pub-id-type="pmid">38274800</article-id>
        <article-id pub-id-type="doi">10.3389/fimmu.2023.1282758</article-id>
        <title-group>
          <article-title>Gamma/delta T cells as cellular vehicles for anti-tumor immunity</article-title>
        </title-group>
        <contrib-group>
          <contrib contrib-type="author">
            <name><surname>Wang</surname></name>
            <uri xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="https://loop.frontiersin.org/people/1710879"/>
          </contrib>
        </contrib-group>
        <author-notes>
          <fn><p>ORCID: <uri xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="https://orcid.org/0000-0003-2471-4641">orcid.org/0000-0003-2471-4641</uri></p></fn>
        </author-notes>
        <abstract>
          <p>Adoptive cellular immunotherapy can use gamma/delta T cells <italic toggle="yes">in vivo</italic>.</p>
        </abstract>
      </article-meta>
    </front>
    <body>
      <sec>
        <title>Introduction</title>
        <p>Recent advances in genomic editing of cells (<xref rid="B1" ref-type="bibr">1</xref>-<xref rid="B3" ref-type="bibr">3</xref>) have propelled cellular immunotherapy.</p>
      </sec>
    </body>
    <back>
      <ref-list>
        <title>References</title>
        <ref id="B1"><label>1</label><mixed-citation><article-title>Genome editing study</article-title>. doi: <pub-id pub-id-type="doi">10.1000/test</pub-id></mixed-citation></ref>
      </ref-list>
    </back>
  </article>
</pmc-articleset>`;

    const articles = parsePmcEfetchXml(xml);
    expect(articles[0].abstract).toContain('Adoptive cellular immunotherapy');
    expect(articles[0].full_text).toContain('Introduction');
    expect(articles[0].full_text).toContain('(1-3)');
    expect(articles[0].full_text).not.toContain('Genome editing study');
    expect(articles[0].references).toEqual(['1 Genome editing study. doi: 10.1000/test']);
  });

  it('finds ref-list nodes nested under back sections', () => {
    const xml = `<?xml version="1.0"?>
<pmc-articleset>
  <article>
    <front>
      <article-meta>
        <article-id pub-id-type="pmcid">999</article-id>
        <title-group>
          <article-title>Nested references test</article-title>
        </title-group>
      </article-meta>
    </front>
    <body>
      <sec>
        <title>Data availability statement</title>
        <p>Code is available from the project repository.</p>
      </sec>
    </body>
    <back>
      <sec sec-type="supplementary-material">
        <title>Supplementary material</title>
        <p>Supplementary material is available online.</p>
      </sec>
      <sec>
        <ref-list>
          <title>References</title>
          <ref id="B1"><label>1</label><mixed-citation><article-title>Nested reference</article-title>. doi: <pub-id pub-id-type="doi">10.1000/nested</pub-id></mixed-citation></ref>
        </ref-list>
      </sec>
    </back>
  </article>
</pmc-articleset>`;

    const articles = parsePmcEfetchXml(xml);
    expect(articles[0].full_text).toContain('Data availability statement');
    expect(articles[0].references).toEqual(['1 Nested reference. doi: 10.1000/nested']);
  });

  it('decodes character references and XML entities once, like literal UTF-8 text', () => {
    // PMC EFetch mostly sends literal UTF-8 characters; they must come out the
    // same as the equivalent references.
    const nbsp = String.fromCodePoint(0xa0);
    const thinSpace = String.fromCodePoint(0x2009);
    const xml = `<?xml version="1.0"?>
<pmc-articleset>
  <article>
    <front>
      <article-meta>
        <article-id pub-id-type="pmcid">12345</article-id>
        <title-group>
          <article-title>Venetoclax &amp; azacitidine in patients aged &#x2265;70&#xa0;years with <italic>TP53</italic>-mutated AML</article-title>
        </title-group>
        <abstract>
          <p>Median age was 74&#x2009;years; Cox &#x1d6fd; was 0.42 (P &#x3c; 0.001) and Cronbach &#120572; was 0.91.</p>
        </abstract>
      </article-meta>
    </front>
    <body>
      <sec>
        <title>Methods</title>
        <p>Samples were analyzed at H&#xf4;pital Saint-Louis and Universit&#233; Paris Cit&#xe9;; hemoglobin was &lt;10 g/dL.</p>
        <p>Patients received 400${thinSpace}mg${nbsp}daily.</p>
        <p>Escaped text stays escaped: &amp;lt;, &amp;#x2265;, &#38;amp; and &#38;#x2265;.</p>
      </sec>
    </body>
  </article>
</pmc-articleset>`;

    const [article] = parsePmcEfetchXml(xml);

    expect(article.title).toBe(
      'Venetoclax & azacitidine in patients aged ≥70 years with TP53-mutated AML'
    );
    expect(article.abstract).toBe(
      `Median age was 74 years; Cox ${MATH_ITALIC_BETA} was 0.42 (P < 0.001) and Cronbach ${MATH_ITALIC_ALPHA} was 0.91.`
    );
    expect(article.full_text).toBe(
      [
        'Methods',
        'Samples were analyzed at Hôpital Saint-Louis and Université Paris Cité; hemoglobin was <10 g/dL.',
        'Patients received 400 mg daily.',
        'Escaped text stays escaped: &lt;, &#x2265;, &amp; and &#x2265;.',
      ].join('\n')
    );
  });

  it('leaves character references inside CDATA sections undecoded', () => {
    const xml = `<pmc-articleset><article>
      <front><article-meta><article-id pub-id-type="pmcid">12345</article-id></article-meta></front>
      <body><sec><p><![CDATA[Written as &#x2265; in the source]]></p></sec></body>
    </article></pmc-articleset>`;

    expect(parsePmcEfetchXml(xml)[0].full_text).toBe('Written as &#x2265; in the source');
  });
});

describe('parsePmcEfetchXml tables', () => {
  function bodyWith(content: string): string {
    return `<pmc-articleset><article>
      <front><article-meta><article-id pub-id-type="pmcid">PMC1</article-id></article-meta></front>
      <body><sec><title>Results</title>${content}</sec></body>
    </article></pmc-articleset>`;
  }

  // Shape of PMC6097750 Table 3: two levels of spanned column headings, a
  // group row across the whole table, and empty cells.
  const table3 = `<table-wrap id="Tab3"><label>Table 3</label>
    <caption><p>Univariate and multivariate analyses</p></caption>
    <table><thead>
      <tr><th rowspan="3">Variable</th><th colspan="4">OS</th><th colspan="4">DFS</th></tr>
      <tr><th colspan="2">Univariate</th><th colspan="2">Multivariate</th><th colspan="2">Univariate</th><th colspan="2">Multivariate</th></tr>
      <tr><th>RR</th><th><italic>P</italic></th><th>RR</th><th><italic>P</italic></th><th>RR</th><th><italic>P</italic></th><th>RR</th><th><italic>P</italic></th></tr>
    </thead><tbody>
      <tr><td colspan="9">Age (years)</td></tr>
      <tr><td> &lt; 45</td><td>1 (reference)</td><td/><td>1 (reference)</td><td/><td>1 (reference)</td><td/><td>1 (reference)</td><td/></tr>
      <tr><td>&#x2265; 55</td><td>1.48 (1.01&#x2013;2.17)</td><td>0.046</td><td>0.94</td><td>0.168</td><td>1.17</td><td>0.481</td><td>0.52</td><td>0.015</td></tr>
    </tbody></table>
    <table-wrap-foot><p>RR, relative risk</p></table-wrap-foot>
  </table-wrap>`;

  it('writes each table row on its own line with spanned headings repeated', () => {
    const [article] = parsePmcEfetchXml(
      bodyWith(`<p>Results are shown in <xref ref-type="table" rid="Tab3">Table 3</xref>.${table3}</p>`)
    );

    expect(article.full_text).toBe(
      [
        'Results',
        'Results are shown in Table 3.',
        'Table 3: Univariate and multivariate analyses',
        '| Variable | OS | OS | OS | OS | DFS | DFS | DFS | DFS |',
        '| Variable | Univariate | Univariate | Multivariate | Multivariate | Univariate | Univariate | Multivariate | Multivariate |',
        '| Variable | RR | P | RR | P | RR | P | RR | P |',
        '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
        '| Age (years) |',
        '| < 45 | 1 (reference) | | 1 (reference) | | 1 (reference) | | 1 (reference) | |',
        '| ≥ 55 | 1.48 (1.01–2.17) | 0.046 | 0.94 | 0.168 | 1.17 | 0.481 | 0.52 | 0.015 |',
        'RR, relative risk',
      ].join('\n')
    );
  });

  it('keeps th and td cells of one row in column order, and numbers as written', () => {
    const [article] = parsePmcEfetchXml(
      bodyWith(`<table-wrap><label>Table 1</label><table>
        <tr><th>Arm</th><td>0.50</td><td>1.0</td></tr>
        <tr><th>Total</th><td rowspan="2">10|20</td><td>007</td></tr>
        <tr><th>Missing</th><td>3</td></tr>
      </table></table-wrap>`)
    );

    expect(article.full_text).toBe(
      [
        'Results',
        'Table 1',
        '| Arm | 0.50 | 1.0 |',
        '| Total | 10\\|20 | 007 |',
        '| Missing | 10\\|20 | 3 |',
      ].join('\n')
    );
  });

  it('writes figures inside paragraphs on their own line', () => {
    const [article] = parsePmcEfetchXml(
      bodyWith(`<p>See the curves.<fig id="F1"><label>Fig. 1</label><caption><p>Survival</p></caption></fig></p>`)
    );

    expect(article.full_text).toBe('Results\nSee the curves.\nFig. 1: Survival');
  });

  // Shape of PMC10330221, an NIH author manuscript: the body only refers to
  // the tables, which sit in <floats-group> after <back>.
  it('appends figures and tables from floats-group after the body text', () => {
    const [article] = parsePmcEfetchXml(`<pmc-articleset><article>
      <front><article-meta><article-id pub-id-type="pmcid">PMC1</article-id></article-meta></front>
      <body><sec><title>Diagnosis</title><p>Criteria are listed in <xref ref-type="table" rid="T1">Table 1</xref>.</p></sec></body>
      <back><ref-list><ref id="R1"><label>1</label><mixed-citation>A reference.</mixed-citation></ref></ref-list></back>
      <floats-group>
        <fig id="F1"><label>Figure 1.</label><caption><p>Treatment algorithm</p></caption></fig>
        <table-wrap id="T1"><label>Table 1.</label><caption><p>Diagnostic criteria</p></caption>
          <table><thead><tr><th>Criterion</th><th>Threshold</th></tr></thead>
          <tbody><tr><td>Hypertriglyceridemia</td><td>&#x2265;265 mg/dL</td></tr></tbody></table>
          <table-wrap-foot><p>Fasting values.</p></table-wrap-foot>
        </table-wrap>
      </floats-group>
    </article></pmc-articleset>`);

    expect(article.full_text).toBe(
      [
        'Diagnosis',
        'Criteria are listed in Table 1.',
        'Figure 1.: Treatment algorithm',
        'Table 1.: Diagnostic criteria',
        '| Criterion | Threshold |',
        '| --- | --- |',
        '| Hypertriglyceridemia | ≥265 mg/dL |',
        'Fasting values.',
      ].join('\n')
    );
    expect(article.references).toEqual(['1 A reference.']);
  });

  it('leaves floats-group out when the article has no body text', () => {
    const [article] = parsePmcEfetchXml(`<pmc-articleset><article>
      <front><article-meta><article-id pub-id-type="pmcid">PMC1</article-id></article-meta></front>
      <floats-group><table-wrap><label>Table 1</label><table><tr><td>1</td></tr></table></table-wrap></floats-group>
    </article></pmc-articleset>`);

    expect(article.full_text).toBe('');
  });
});

describe('parsePmcEfetchXml block elements', () => {
  function article(content: string, abstract = '') {
    return parsePmcEfetchXml(`<pmc-articleset><article>
      <front><article-meta><article-id pub-id-type="pmcid">PMC1</article-id>${abstract}</article-meta></front>
      <body>${content}</body>
    </article></pmc-articleset>`)[0];
  }
  const fullText = (content: string) => article(content).full_text.split('\n');

  // Shape of PMC7204798, a guideline whose recommendations are bare lists.
  it('writes a list directly under a section, one line per item', () => {
    expect(
      fullText(`<sec><title>Recommendations</title><list list-type="bullet">
        <list-item><p>Offer <italic>azithromycin</italic> (three or more per year). (A)</p></list-item>
        <list-item><p>Second.</p></list-item>
      </list></sec>`)
    ).toEqual(['Recommendations', '- Offer azithromycin (three or more per year). (A)', '- Second.']);
  });

  it('keeps paragraphs, lists, tables, and subsections in document order', () => {
    expect(
      fullText(`<p>Lead.</p><sec><title>S</title><p>Before:</p>
        <list><list-item><p>A</p></list-item></list>
        <p>Between.</p>
        <table-wrap><label>Table 1</label><table><tr><td>1</td></tr></table></table-wrap>
        <p>After.</p>
        <sec><title>Sub</title><p>Inner.</p></sec></sec>`)
    ).toEqual(['Lead.', 'S', 'Before:', '- A', 'Between.', 'Table 1', '| 1 |', 'After.', 'Sub', 'Inner.']);
  });

  it('writes nested lists after their parent item, and lists inside paragraphs', () => {
    expect(
      fullText(`<sec><title>S</title><p>Intro: <list><title>Steps</title>
        <list-item><label>1.</label><p>One.</p><p>More.</p>
          <list><list-item><label>&#x2022;</label><p>One a.</p></list-item></list></list-item>
        <list-item><p>Two:<list><list-item><p>Two a.</p></list-item></list></p></list-item>
      </list></p></sec>`)
    ).toEqual(['S', 'Intro:', 'Steps', '- 1. One. More.', '- One a.', '- Two:', '- Two a.']);
  });

  it('writes boxed text, quotes, and definition lists', () => {
    expect(
      fullText(`<sec><title>S</title>
        <boxed-text><label>Box 1</label><caption><title>Key points</title></caption>
          <p>CCC</p><list><list-item><p>Point</p></list-item></list>
          <sec><title>Inner</title><p>Text</p></sec></boxed-text>
        <disp-quote><p>DDD</p><attrib>A patient</attrib></disp-quote>
        <def-list><def-item><term>EEE</term><def><p>FFF</p></def></def-item></def-list></sec>`)
    ).toEqual([
      'S',
      'Box 1: Key points',
      'CCC',
      '- Point',
      'Inner',
      'Text',
      'DDD',
      'A patient',
      '- EEE: FFF',
    ]);
  });

  it('writes the text of block elements it has no format for, but not references', () => {
    expect(
      fullText(`<sec><title>S</title><preformat>code here</preformat><p>P</p>
        <verse-group><verse-line>line</verse-line></verse-group>
        <ref-list><title>References</title><ref><mixed-citation>R.</mixed-citation></ref></ref-list></sec>`)
    ).toEqual(['S', 'code here', 'P', 'line']);
  });

  it('does not count supplementary file captions as body text', () => {
    expect(
      article('<supplementary-material><caption><p>Data file</p></caption></supplementary-material>')
        .full_text
    ).toBe('');
  });

  it('includes lists in structured and simple abstracts', () => {
    const structured = article(
      '',
      `<abstract><p>Lead.</p><sec><title>Methods</title><p>One.</p><p>Two.</p></sec>
        <sec><title>Results</title><p>Found:</p><list><list-item><p>A</p></list-item></list></sec></abstract>`
    );
    expect(structured.abstract.split('\n')).toEqual([
      'Lead.',
      'Methods: One. Two.',
      'Results: Found:',
      '- A',
    ]);

    const simple = article('', '<abstract><title>Key points</title><list><list-item><p>B</p></list-item></list></abstract>');
    expect(simple.abstract).toBe('- B');
  });

  it('leaves markup inside CDATA sections as it is', () => {
    expect(fullText('<sec><title>S</title><p><![CDATA[a <p> tag]]></p></sec>')).toEqual(['S', 'a <p> tag']);
  });
});

describe('parsePmcEfetchXml references', () => {
  function backWith(refs: string): string {
    return `<pmc-articleset><article>
      <front><article-meta><article-id pub-id-type="pmcid">PMC1</article-id></article-meta></front>
      <body><p>Body.</p></body>
      <back><ref-list><title>References</title>${refs}</ref-list></back>
    </article></pmc-articleset>`;
  }

  it('keeps mixed-citation punctuation in place (Blood Advances style)', () => {
    const [article] = parsePmcEfetchXml(
      backWith(`<ref id="B1"><label>1.</label><mixed-citation publication-type="journal"><person-group person-group-type="author"><string-name><surname>Chiaretti</surname>
<given-names>S</given-names></string-name>, <string-name><surname>Vitale</surname>
<given-names>A</given-names></string-name>, <etal/></person-group>. <article-title>Clinico-biological features</article-title>. <source>Haematologica.</source>
<year>2013</year>;<volume>98</volume>(<issue>11</issue>):<fpage>1702</fpage>-<lpage>1710</lpage>.<pub-id pub-id-type="pmid">23716539</pub-id>
<pub-id pub-id-type="doi">10.3324/haematol.2012.080432</pub-id></mixed-citation></ref>`)
    );

    expect(article.references).toEqual([
      '1. Chiaretti S, Vitale A, et al. Clinico-biological features. Haematologica. 2013;98(11):1702-1710. PMID: 23716539 doi: 10.3324/haematol.2012.080432',
    ]);
    expect(article.full_text).toBe('Body.');
  });

  it('adds the punctuation some publishers leave out around <etal/> (Nature style)', () => {
    const [article] = parsePmcEfetchXml(
      backWith(`<ref id="R1"><label>1.</label><mixed-citation><name><surname>Kandoth</surname><given-names>C</given-names></name><etal/><article-title>Mutational landscape</article-title>. <source>Nature</source><volume>502</volume>, <fpage>333</fpage>&#x2013;<lpage>339</lpage> (<year>2013</year>).</mixed-citation></ref>`)
    );

    expect(article.references).toEqual([
      '1. Kandoth C, et al. Mutational landscape. Nature 502, 333–339 (2013).',
    ]);
  });

  it('formats element-citation parts, which carry no punctuation', () => {
    const [article] = parsePmcEfetchXml(
      backWith(`<ref id="CR1"><label>1.</label><element-citation publication-type="journal"><person-group person-group-type="author"><name><surname>Chiaretti</surname><given-names>S</given-names></name><name><surname>Foa</surname><given-names>R</given-names></name><collab>GIMEMA Group</collab></person-group><article-title>Clinico-biological features</article-title><source>Haematologica</source><year>2013</year><volume>98</volume><fpage>1702</fpage><lpage>1710</lpage><pub-id pub-id-type="doi">10.3324/haematol.2012.080432</pub-id><pub-id pub-id-type="pmid">23716539</pub-id></element-citation></ref>`)
    );

    expect(article.references).toEqual([
      '1. Chiaretti S, Foa R, GIMEMA Group. Clinico-biological features. Haematologica. 2013;98:1702-1710. doi: 10.3324/haematol.2012.080432 PMID: 23716539',
    ]);
  });

  it('omits references when the article has no ref-list', () => {
    const [article] = parsePmcEfetchXml(
      `<pmc-articleset><article><front><article-meta><article-id pub-id-type="pmcid">PMC1</article-id></article-meta></front><body><p>Body.</p></body></article></pmc-articleset>`
    );

    expect(article).not.toHaveProperty('references');
  });
});

describe('parsePmcAccessXml', () => {
  it('reads open-access flag, license code, and copyright from PMC custom-meta', () => {
    const xml = `<pmc-articleset><article>
      <front><article-meta>
        <article-id pub-id-type="pmcid">PMC10873872</article-id>
        <permissions>
          <copyright-statement>© 2023 The Authors</copyright-statement>
          <license><ali:license_ref>https://creativecommons.org/licenses/by-nc-nd/4.0/</ali:license_ref></license>
        </permissions>
        <custom-meta-group>
          <custom-meta><meta-name>pmc-status-qastatus</meta-name><meta-value>0</meta-value></custom-meta>
          <custom-meta><meta-name>pmc-prop-open-access</meta-name><meta-value>yes</meta-value></custom-meta>
          <custom-meta><meta-name>pmc-license-ref</meta-name><meta-value>CC BY-NC-ND</meta-value></custom-meta>
        </custom-meta-group>
      </article-meta></front>
      <body><sec><p>Results were <italic>significant</italic>.</p></sec></body>
    </article></pmc-articleset>`;

    expect(parsePmcAccessXml(xml)).toEqual([
      {
        pmcid: 'PMC10873872',
        isOpenAccess: true,
        isAuthorManuscript: false,
        hasFullText: true,
        license: 'CC BY-NC-ND',
        copyrightStatement: '© 2023 The Authors',
      },
    ]);
  });

  it('reports no full text and not open access for publisher-restricted records', () => {
    const xml = `<pmc-articleset><article>
      <!--The publisher of this article does not allow downloading of the full text in XML form.-->
      <front><article-meta>
        <article-id pub-id-type="pmcid">PMC13580969</article-id>
        <custom-meta-group>
          <custom-meta><meta-name>pmc-prop-open-access</meta-name><meta-value>no</meta-value></custom-meta>
        </custom-meta-group>
      </article-meta></front>
    </article></pmc-articleset>`;

    expect(parsePmcAccessXml(xml)).toEqual([
      { pmcid: 'PMC13580969', isOpenAccess: false, isAuthorManuscript: false, hasFullText: false },
    ]);
  });

  it('decodes character references in license and copyright strings', () => {
    const xml = `<pmc-articleset><article>
      <front><article-meta>
        <article-id pub-id-type="pmcid">PMC11111111</article-id>
        <permissions>
          <copyright-statement>&#xa9; 2025 Fran&#231;ois M&#xfc;ller &amp; Siobh&#xe1;n O&#x27;Neil</copyright-statement>
        </permissions>
        <custom-meta-group>
          <custom-meta><meta-name>pmc-prop-open-access</meta-name><meta-value>yes</meta-value></custom-meta>
          <custom-meta><meta-name>pmc-license-ref</meta-name><meta-value>CC&#xa0;BY-NC-ND</meta-value></custom-meta>
        </custom-meta-group>
      </article-meta></front>
      <body><sec><p>Results were significant.</p></sec></body>
    </article></pmc-articleset>`;

    expect(parsePmcAccessXml(xml)).toEqual([
      {
        pmcid: 'PMC11111111',
        isOpenAccess: true,
        isAuthorManuscript: false,
        hasFullText: true,
        license: 'CC BY-NC-ND',
        copyrightStatement: "© 2025 François Müller & Siobhán O'Neil",
      },
    ]);
  });
});

const pmcArticle = (body: string, meta = '', back = '') => `<pmc-articleset><article>
  <front><article-meta><article-id pub-id-type="pmcid">PMC1</article-id>${meta}</article-meta></front>
  <body><p>${body}</p></body>${back}
</article></pmc-articleset>`;

describe('superscripts', () => {
  const fullText = (body: string) => parsePmcEfetchXml(pmcArticle(body))[0].full_text;

  it.each([
    ['50 × 10<sup>9</sup>/L', '50 × 10^9/L'],
    ['50 × 10 <sup>9</sup>/L', '50 × 10 ^9/L'],
    ['10<sup>&#x2212;3</sup> M', '10^−3 M'],
    ['10<italic><sup>-3</sup></italic> M', '10^-3 M'],
    ['30 mg/m<sup>2</sup>', '30 mg/m^2'],
    ['Ca<sup>2+</sup>', 'Ca^2+'],
    ['2<sup>−ΔΔCt</sup>', '2^−ΔΔCt'],
  ])('writes the exponent of %s with a caret', (xml, expected) => {
    expect(fullText(xml)).toBe(expected);
  });

  it.each([
    ['CD34<sup>+</sup>CD38<sup>−</sup> cells', 'CD34+CD38− cells'],
    ['[<sup>18</sup>F]FDG', '[18F]FDG'],
    ['10 <sup>18</sup>F-FDG scans', '10 18F-FDG scans'],
    ['JAK2<sup>V617F</sup>', 'JAK2V617F'],
    ['the 1<sup>st</sup> cycle', 'the 1st cycle'],
  ])('leaves %s as plain text', (xml, expected) => {
    expect(fullText(xml)).toBe(expected);
  });

  const cite = (n: number) => `<xref ref-type="bibr" rid="R${n}">${n}</xref>`;

  it('writes superscript citations in brackets', () => {
    expect(fullText(`HLH-94<sup>${cite(66)}</sup> and MAS.<sup>${cite(3)}–${cite(5)}</sup>`)).toBe(
      'HLH-94[66] and MAS.[3–5]'
    );
    expect(fullText('Thorax.<xref rid="R1" ref-type="bibr"><sup>1</sup></xref>')).toBe('Thorax.[1]');
  });

  it('does not add a second pair of brackets', () => {
    expect(fullText(`A<sup>[${cite(1)}]</sup> B [<sup>${cite(2)}</sup>] C [${cite(3)}]`)).toBe(
      'A[1] B [2] C [3]'
    );
  });

  it('does not join a table cell to the superscript of the next one', () => {
    const table =
      '<table-wrap><table><tbody><tr><td>5</td><td><sup>1</sup>Note</td></tr></tbody></table></table-wrap>';
    expect(fullText(table)).toBe('| 5 | 1Note |');
  });

  it('keeps exponents in PubMed titles and abstracts', () => {
    const [article] = parsePubmedEfetchXml(`<PubmedArticleSet><PubmedArticle><MedlineCitation>
      <PMID>1</PMID><Article><ArticleTitle>Platelets below 30&#xd7;10<sup>9</sup>/L</ArticleTitle>
      <Abstract><AbstractText>Dose 375 mg/m<sup>2</sup>.</AbstractText></Abstract></Article>
    </MedlineCitation></PubmedArticle></PubmedArticleSet>`);
    expect(article.title).toBe('Platelets below 30×10^9/L');
    expect(article.abstract).toBe('Dose 375 mg/m^2.');
  });
});

describe('notices', () => {
  const pubmed = (entries: string) =>
    parsePubmedEfetchXml(`<PubmedArticleSet><PubmedArticle><MedlineCitation><PMID>1</PMID>
      <CommentsCorrectionsList>${entries}</CommentsCorrectionsList>
    </MedlineCitation></PubmedArticle></PubmedArticleSet>`)[0];
  const entry = (type: string, pmid = '') =>
    `<CommentsCorrections RefType="${type}"><RefSource>${type} source</RefSource>${pmid && `<PMID Version="1">${pmid}</PMID>`}</CommentsCorrections>`;

  it('lists notices about a PubMed article', () => {
    const { notices } = pubmed(
      entry('CommentIn', '9') +
        entry('RetractionIn', '2') +
        entry('ExpressionOfConcernIn', '3') +
        entry('ErratumIn') +
        entry('RetractedandRepublishedIn', '4') +
        entry('CorrectedandRepublishedIn', '5')
    );
    expect(notices).toEqual([
      { type: 'retraction', citation: 'RetractionIn source', pmid: '2' },
      { type: 'expression_of_concern', citation: 'ExpressionOfConcernIn source', pmid: '3' },
      { type: 'correction', citation: 'ErratumIn source' },
      { type: 'retracted_and_republished', citation: 'RetractedandRepublishedIn source', pmid: '4' },
      { type: 'corrected_and_republished', citation: 'CorrectedandRepublishedIn source', pmid: '5' },
    ]);
  });

  it('leaves notices out of a retraction notice and of an article without any', () => {
    expect(pubmed(entry('RetractionOf', '2') + entry('ErratumFor', '3'))).not.toHaveProperty('notices');
    expect(parsePmcEfetchXml(pmcArticle('Text.'))[0]).not.toHaveProperty('notices');
  });

  it('lists notices that PMC links to an article', () => {
    const meta = `
      <related-article related-article-type="retraction-forward" ext-link-type="pmc" xlink:href="PMC6598691"><article-title>Notice of retraction</article-title><volume>142</volume><issue>7</issue><date><day>30</day><month>5</month><year>2019</year></date><fpage>e38</fpage><lpage>e38</lpage><source>Brain</source><pub-id pub-id-type="doi">10.1/x</pub-id><pub-id pub-id-type="pmid">31145450</pub-id></related-article>
      <related-article related-article-type="expression-of-concern" ext-link-type="pubmed" xlink:href="42"/>
      <related-article related-article-type="commentary" ext-link-type="pmc" xlink:href="PMC9"/>`;
    expect(parsePmcEfetchXml(pmcArticle('Text.', meta))[0].notices).toEqual([
      {
        type: 'retraction',
        citation: 'Notice of retraction. Brain. 2019;142(7):e38. doi: 10.1/x',
        pmid: '31145450',
        pmcid: 'PMC6598691',
      },
      { type: 'expression_of_concern', citation: '', pmid: '42' },
    ]);
  });

  it('ignores notices about a cited article', () => {
    const back = `<back><ref-list><ref id="B1"><element-citation><source>Cited</source>
      <related-article related-article-type="retraction-forward" ext-link-type="pmc" xlink:href="PMC2"/>
    </element-citation></ref></ref-list></back>`;
    expect(parsePmcEfetchXml(pmcArticle('Text.', '', back))[0]).not.toHaveProperty('notices');
  });
});
