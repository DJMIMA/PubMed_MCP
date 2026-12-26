/**
 * MCP server setup and tool registration.
 *
 * All seven PubMed tools are registered here. Each tool handler calls
 * the appropriate function from src/tools/, catches errors, and returns
 * a text content block (never throws — MCP protocol requires graceful errors).
 */

import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { NcbiClient } from './pubmed/client.js';
import { packageVersion } from './version.js';

import {
  searchArticlesSchema,
  searchArticles,
} from './tools/searchArticles.js';
import {
  getArticleMetadataSchema,
  getArticleMetadata,
} from './tools/getArticleMetadata.js';
import {
  findRelatedArticlesSchema,
  findRelatedArticles,
} from './tools/findRelatedArticles.js';
import {
  lookupArticleByCitationSchema,
  lookupArticleByCitation,
} from './tools/lookupArticleByCitation.js';
import {
  convertArticleIdsSchema,
  convertArticleIds,
} from './tools/convertArticleIds.js';
import {
  getFullTextArticleSchema,
  getFullTextArticle,
} from './tools/getFullTextArticle.js';
import {
  getCopyrightStatusSchema,
  getCopyrightStatus,
} from './tools/getCopyrightStatus.js';

/**
 * Create and return a configured MCP server instance.
 *
 * @param client NCBI client used by every tool. Rate limiting is per client,
 *   so pass one shared client when creating several servers (HTTP mode
 *   creates one per request). Defaults to a new client.
 */
export function createServer(client: NcbiClient = new NcbiClient()): McpServer {
  const server = new McpServer(
    {
      name: 'pubmed',
      version: packageVersion(),
    },
    // The tools are fixed at startup, so clients need not watch for changes.
    // The SDK declares listChanged: true unless told otherwise.
    { capabilities: { tools: { listChanged: false } } },
  );

  // ── search_articles ──────────────────────────────────────────────────────

  server.registerTool(
    'search_articles',
    {
      description:
        'Search PubMed for biomedical articles. Returns PMIDs and result set metadata. ' +
        'Untagged terms undergo automatic term mapping (ATM); use field to restrict all ' +
        'untagged terms to one PubMed field. Explicit field tags in the query take ' +
        'precedence for tagged terms. Before concluding that a low or zero count means ' +
        'no literature exists, inspect query_translation, warnings, and errors. To search ' +
        'multiple words reliably in one field, tag each term; when a quoted phrase is not ' +
        'indexed, use a proximity search such as [ti:~0] or [tiab:~0]. ' +
        'Set include_summaries to also get the title, year, and journal of each PMID ' +
        'without abstracts; use get_article_metadata to retrieve full details.',
      inputSchema: z.object(searchArticlesSchema),
    },
    async (params) => {
      try {
        const result = await searchArticles(params, client);
        return { content: [{ type: 'text', text: JSON.stringify(result) }] };
      } catch (err) {
        return { content: [{ type: 'text', text: formatError(err, 'search_articles') }] };
      }
    }
  );

  // ── get_article_metadata ─────────────────────────────────────────────────

  server.registerTool(
    'get_article_metadata',
    {
      description:
        'Retrieve complete metadata for up to 200 PubMed articles by PMID. ' +
        'Returns title, abstract, authors, journal info, ' +
        'publication date, MeSH terms, keywords, and article type for each article, ' +
        'plus citation_text, a one-line reference for a citation list; citation_text ' +
        'names the first author whatever authors is set to. ' +
        'Affiliations are left out unless include_affiliations is true. ' +
        'Long author lists use a lot of context: set authors ' +
        '(first_last, first, none) to return fewer; ' +
        'author_count always gives the full number of authors. ' +
        'Book records such as GeneReviews chapters have empty journal and citation fields ' +
        'and a book object (book title, publisher, editors). ' +
        'notices, present only when there are any, lists the retractions, expressions of ' +
        'concern, and corrections published about the article: check it before relying on ' +
        'the article, and tell the user about a retraction or expression of concern. ' +
        'Requested PMIDs that PubMed does not return are listed in errors.',
      inputSchema: z.object(getArticleMetadataSchema),
    },
    async (params) => {
      try {
        const result = await getArticleMetadata(params, client);
        return { content: [{ type: 'text', text: JSON.stringify(result) }] };
      } catch (err) {
        return {
          content: [{ type: 'text', text: formatError(err, 'get_article_metadata') }],
        };
      }
    }
  );

  // ── find_related_articles ────────────────────────────────────────────────

  server.registerTool(
    'find_related_articles',
    {
      description:
        'Find articles related to one or more PubMed articles using NCBI ELink. ' +
        'Supports similar articles, PMC articles that cite the source, ' +
        'and cross-database links to NCBI Gene, Protein, or Nucleotide databases. ' +
        'Returned links are IDs in the target database: PMIDs for similar_articles, ' +
        'numeric PMC IDs without the "PMC" prefix for citing_pmc_articles (convert them ' +
        'with convert_article_ids, id_type pmcid), and Gene or RefSeq record IDs for ' +
        'the linked_* types.',
      inputSchema: z.object(findRelatedArticlesSchema),
    },
    async (params) => {
      try {
        const result = await findRelatedArticles(params, client);
        return { content: [{ type: 'text', text: JSON.stringify(result) }] };
      } catch (err) {
        return {
          content: [{ type: 'text', text: formatError(err, 'find_related_articles') }],
        };
      }
    }
  );

  // ── lookup_article_by_citation ────────────────────────────────────────────

  server.registerTool(
    'lookup_article_by_citation',
    {
      description:
        'Look up PubMed IDs for articles given structured citation information ' +
        '(journal, year, volume, first page, first author). ' +
        'Useful for verifying references or resolving citations found in manuscripts. ' +
        'Each result echoes its key; pmid is an empty string when no article matched.',
      inputSchema: z.object(lookupArticleByCitationSchema),
    },
    async (params) => {
      try {
        const result = await lookupArticleByCitation(params, client);
        return { content: [{ type: 'text', text: JSON.stringify(result) }] };
      } catch (err) {
        return {
          content: [
            { type: 'text', text: formatError(err, 'lookup_article_by_citation') },
          ],
        };
      }
    }
  );

  // ── convert_article_ids ──────────────────────────────────────────────────

  server.registerTool(
    'convert_article_ids',
    {
      description:
        'Convert article identifiers between PMID, PMCID, and DOI formats. ' +
        'For example, convert a list of PMIDs to DOIs, or find the PMCID for a DOI. ' +
        'Uses the NCBI PMC ID Converter service, up to 200 IDs per request. ' +
        'IDs it cannot convert come back as records with errmsg set.',
      inputSchema: z.object(convertArticleIdsSchema),
    },
    async (params) => {
      try {
        const result = await convertArticleIds(params, client);
        return { content: [{ type: 'text', text: JSON.stringify(result) }] };
      } catch (err) {
        return {
          content: [{ type: 'text', text: formatError(err, 'convert_article_ids') }],
        };
      }
    }
  );

  // ── get_full_text_article ────────────────────────────────────────────────

  server.registerTool(
    'get_full_text_article',
    {
      description:
        'Retrieve the full text of articles from PubMed Central (PMC). ' +
        'full_text is the article body as plain text: all sections, figure captions, ' +
        'and tables, each table row on its own line with cells separated by " | " ' +
        '(cells spanning several columns are repeated under each column). ' +
        'Figures and tables that the XML keeps after the body, as in NIH author ' +
        'manuscripts, come at the end of full_text. ' +
        'Exponents are written with a caret (10^9/L) and superscript citations in ' +
        'brackets ([12]). ' +
        'references lists the references separately, one formatted string each. ' +
        'notices, present only when there are any, lists the retractions, expressions of ' +
        'concern, and corrections that PMC links to the article: tell the user about a ' +
        'retraction or expression of concern. ' +
        'Full text is available for PMC articles whose publisher allows full-text ' +
        'download; unavailable articles are reported in the errors array. ' +
        'articles follows the order of pmc_ids but leaves out unavailable ones, so ' +
        'identify each article by identifiers.pmcid, not by position. ' +
        'Starting from PMIDs, get_copyright_status returns each pmcid and has_full_text.',
      inputSchema: z.object(getFullTextArticleSchema),
    },
    async (params) => {
      try {
        const result = await getFullTextArticle(params, client);
        return { content: [{ type: 'text', text: JSON.stringify(result) }] };
      } catch (err) {
        return {
          content: [{ type: 'text', text: formatError(err, 'get_full_text_article') }],
        };
      }
    }
  );

  // ── get_copyright_status ─────────────────────────────────────────────────

  server.registerTool(
    'get_copyright_status',
    {
      description:
        'Check the copyright and open-access status for PubMed articles. ' +
        'has_full_text: true means get_full_text_article can return the article text; ' +
        'it is false for articles not in PMC and for PMC articles whose publisher ' +
        'does not allow full-text download. availability gives the reason: ' +
        'open_access (PMC Open Access subset), author_manuscript (e.g., NIH Public Access; ' +
        'is_open_access says whether it is also in the OA subset), pmc_other (free in PMC ' +
        'otherwise), pmc_web_only (in PMC, but full text only on the PMC website), ' +
        'not_in_pmc, or unknown (EFetch returned no record). Also reports the license code ' +
        '(e.g., CC BY, CC BY-NC-ND) or, when there is none, license_text with the terms ' +
        'stated in the article; the copyright statement; and whether PMC marks the article ' +
        'open access.',
      inputSchema: z.object(getCopyrightStatusSchema),
    },
    async (params) => {
      try {
        const result = await getCopyrightStatus(params, client);
        return { content: [{ type: 'text', text: JSON.stringify(result) }] };
      } catch (err) {
        return {
          content: [{ type: 'text', text: formatError(err, 'get_copyright_status') }],
        };
      }
    }
  );

  return server;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function formatError(err: unknown, tool: string): string {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`[${tool}] Error: ${message}\n`);
  return JSON.stringify({ error: `Error occurred during tool execution: ${message}` });
}
