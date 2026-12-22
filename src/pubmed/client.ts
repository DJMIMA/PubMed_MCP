/**
 * NCBI E-utilities HTTP client.
 * Handles rate limiting, API key injection, and request construction.
 *
 * Base URL: https://eutils.ncbi.nlm.nih.gov/entrez/eutils/
 * Rate limits:
 *   - Without API key: 3 requests/sec
 *   - With API key:   10 requests/sec
 * NCBI counts requests by arrival time, so we send at 8 req/s with a key to
 * absorb network jitter, and retry briefly on HTTP 429, 502, 503, and 504.
 */

import https from 'node:https';
import axios from 'axios';

const NCBI_BASE_URL = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/';
const PMC_ID_CONVERTER_URL = 'https://www.ncbi.nlm.nih.gov/pmc/utils/idconv/v1.0/';

/**
 * Shared agent for every NCBI request.
 * - ALPN: pmc.ncbi.nlm.nih.gov answers 403 to Node's default TLS handshake,
 *   which advertises no ALPN protocol; offering http/1.1 is accepted.
 * - keepAlive: reuse TLS connections across calls instead of re-handshaking.
 */
const HTTPS_AGENT = new https.Agent({
  ALPNProtocols: ['http/1.1'],
  keepAlive: true,
});

/**
 * Abort a request when NCBI sends no response headers, or the connection
 * goes idle, for this long. Without it a stalled connection hangs the tool
 * call (and in HTTP mode, the client's request) indefinitely.
 */
const REQUEST_TIMEOUT_MS = 60_000;

/** Options shared by every NCBI request. */
const REQUEST_OPTIONS = {
  httpsAgent: HTTPS_AGENT,
  timeout: REQUEST_TIMEOUT_MS,
  beforeRedirect: refuseRedirectOffNcbi,
};

const TOOL_NAME = 'pubmed-mcp';
/**
 * NCBI requires `email` to be the software developer's address, not an end
 * user's, and registered with NCBI together with `tool`. A forwarding alias,
 * so the maintainer's own address stays private.
 * https://www.ncbi.nlm.nih.gov/books/NBK25497/
 */
const TOOL_EMAIL = 'pubmed-mcp.github.ointment121@simplelogin.com';

// ─── Rate limiter ────────────────────────────────────────────────────────────

class RateLimiter {
  private nextSlot = 0;
  private readonly minInterval: number; // ms

  constructor(requestsPerSecond: number) {
    this.minInterval = 1000 / requestsPerSecond;
  }

  /**
   * Reserve the next send slot synchronously, then wait for it.
   * Reserving before awaiting keeps concurrent callers spaced out instead of
   * letting them all read the same timestamp and fire together.
   */
  async throttle(): Promise<void> {
    const now = Date.now();
    const slot = Math.max(now, this.nextSlot);
    this.nextSlot = slot + this.minInterval;
    if (slot > now) {
      await sleep(slot - now);
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

/**
 * Statuses worth retrying: over the rate limit, or a temporary failure of an
 * NCBI server or gateway. Every request only reads data, so repeating is safe.
 */
const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);
/** Retries after a retryable status before giving up. */
const MAX_RETRIES = 2;
/** Backoff per retry when NCBI sends no usable Retry-After header. */
const RETRY_BACKOFF_MS = 1000;

// ─── Error types ─────────────────────────────────────────────────────────────

export class NcbiNetworkError extends Error {
  constructor(message: string, public readonly cause?: unknown) {
    super(message);
    this.name = 'NcbiNetworkError';
  }
}

export class NcbiApiError extends Error {
  constructor(message: string, public readonly statusCode?: number) {
    super(message);
    this.name = 'NcbiApiError';
  }
}

export class NcbiParseError extends Error {
  constructor(message: string, public readonly cause?: unknown) {
    super(message);
    this.name = 'NcbiParseError';
  }
}

// ─── Client ──────────────────────────────────────────────────────────────────

export class NcbiClient {
  private readonly apiKey: string | undefined;
  private readonly rateLimiter: RateLimiter;

  constructor(apiKey?: string) {
    // Trim whitespace/newlines that can sneak in from Secret Manager or .env files.
    const raw = apiKey ?? process.env.NCBI_API_KEY;
    this.apiKey = raw?.trim() || undefined;
    const rps = this.apiKey ? 8 : 3; // 8 req/s (margin below NCBI's 10 req/s limit for arrival jitter)
    this.rateLimiter = new RateLimiter(rps);
  }

  private commonParams(): Record<string, string> {
    const params: Record<string, string> = {
      tool: TOOL_NAME,
      email: TOOL_EMAIL,
    };
    if (this.apiKey) {
      params['api_key'] = this.apiKey;
    }
    return params;
  }

  /**
   * Throttle, send, and retry on RETRYABLE_STATUSES. Every NCBI call goes through here
   * so each attempt (including retries) takes its own rate-limiter slot.
   */
  private async request<T>(operation: string, send: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      await this.rateLimiter.throttle();
      try {
        return await send();
      } catch (err) {
        if (attempt < MAX_RETRIES && isRetryable(err)) {
          await sleep(retryDelayMs(err, attempt));
          continue;
        }
        throw wrapAxiosError(err, operation, this.apiKey);
      }
    }
  }

  /**
   * ESearch — search PubMed for article IDs.
   * Returns the raw JSON response from NCBI.
   */
  async esearch(params: {
    term: string;
    retmax?: number;
    retstart?: number;
    sort?: string;
    field?: string;
    datetype?: string;
    mindate?: string;
    maxdate?: string;
  }): Promise<EsearchResult> {
    const response = await this.request('esearch', () =>
      axios.get(`${NCBI_BASE_URL}esearch.fcgi`, {
        ...REQUEST_OPTIONS,
        params: {
          ...this.commonParams(),
          db: 'pubmed',
          retmode: 'json',
          retmax: params.retmax ?? 20,
          retstart: params.retstart ?? 0,
          term: params.term,
          ...(params.sort ? { sort: params.sort } : {}),
          ...(params.field ? { field: params.field } : {}),
          ...(params.datetype ? { datetype: params.datetype } : {}),
          ...(params.mindate ? { mindate: params.mindate } : {}),
          ...(params.maxdate ? { maxdate: params.maxdate } : {}),
        },
      })
    );
    return parseEsearchResult(response.data, this.apiKey);
  }

  /**
   * EFetch — retrieve full records from PubMed or PMC.
   * Returns raw XML text.
   */
  async efetch(params: {
    db: string;
    id: string | string[];
    retmode?: string;
    rettype?: string;
  }): Promise<string> {
    const idStr = Array.isArray(params.id) ? params.id.join(',') : params.id;
    const response = await this.request('efetch', () =>
      axios.get(`${NCBI_BASE_URL}efetch.fcgi`, {
        ...REQUEST_OPTIONS,
        params: {
          ...this.commonParams(),
          db: params.db,
          id: idStr,
          retmode: params.retmode ?? 'xml',
          ...(params.rettype ? { rettype: params.rettype } : {}),
        },
        responseType: 'text',
      })
    );
    return response.data as string;
  }

  /**
   * ESummary — document summaries (title, journal, dates) for PubMed IDs.
   * Sent as a POST so that long ID lists fit, as NCBI recommends for more
   * than about 200 IDs. Returns the summaries keyed by PMID; a PMID that NCBI
   * could not find has a summary with only `uid` and `error`.
   */
  async esummary(ids: string[]): Promise<Record<string, EsummaryDocSum>> {
    const body = new URLSearchParams({
      ...this.commonParams(),
      db: 'pubmed',
      retmode: 'json',
      id: ids.join(','),
    });
    const response = await this.request('esummary', () =>
      axios.post(`${NCBI_BASE_URL}esummary.fcgi`, body, { ...REQUEST_OPTIONS })
    );
    return parseEsummaryResult(response.data, this.apiKey);
  }

  /**
   * ELink — find related articles or cross-database links.
   * Accepts multiple IDs and returns the raw JSON response.
   */
  async elink(params: {
    dbfrom: string;
    id: string[];
    linkname: string;
    cmd?: string;
  }): Promise<ElinkResponse> {
    // Build URL manually to allow repeated id= params
    const searchParams = new URLSearchParams({
      ...this.commonParams(),
      dbfrom: params.dbfrom,
      linkname: params.linkname,
      cmd: params.cmd ?? 'neighbor',
      retmode: 'json',
    });
    for (const id of params.id) {
      searchParams.append('id', id);
    }
    const response = await this.request('elink', () =>
      axios.get(`${NCBI_BASE_URL}elink.fcgi?${searchParams.toString()}`, {
        ...REQUEST_OPTIONS,
      })
    );
    return response.data as ElinkResponse;
  }

  /**
   * ECitmatch — look up PubMed IDs from structured citation data.
   * Returns raw text with pipe-delimited fields.
   */
  async ecitmatch(citations: CitationInput[]): Promise<string> {
    const bdata = citations
      .map(
        (c) =>
          [c.journal, c.year, c.volume, c.first_page, c.author, c.key]
            .map(bdataField)
            .join('|') + '|'
      )
      .join('\r');
    const response = await this.request('ecitmatch', () =>
      axios.get(`${NCBI_BASE_URL}ecitmatch.cgi`, {
        ...REQUEST_OPTIONS,
        params: {
          ...this.commonParams(),
          db: 'pubmed',
          retmode: 'xml',
          rettype: 'xml',
          bdata,
        },
        responseType: 'text',
      })
    );
    const contentType = String(response.headers?.['content-type'] ?? '').toLowerCase();
    const text = String(response.data ?? '');
    if (contentType.includes('html') || looksLikeHtml(text)) {
      throw new NcbiApiError(
        'NCBI ecitmatch returned HTML instead of citation match text. ' +
          'Check the ECitMatch endpoint and bdata parameter format.',
        response.status
      );
    }
    return text;
  }

  /**
   * PMC ID Converter — convert between PMID, PMCID, and DOI.
   */
  async idConvert(params: {
    ids: string[];
    idtype?: string;
  }): Promise<IdConvResponse> {
    const response = await this.request('idConvert', () =>
      axios.get(PMC_ID_CONVERTER_URL, {
        ...REQUEST_OPTIONS,
        params: {
          ...this.commonParams(),
          format: 'json',
          ids: params.ids.join(','),
          idtype: params.idtype ?? 'pmid',
          versions: 'no',
        },
      })
    );
    return sanitizeIdConvResponse(response.data as IdConvResponse, this.apiKey);
  }
}

// ─── Internal NCBI response shapes ───────────────────────────────────────────

export interface EsearchResult {
  count: string;
  retmax: string;
  retstart: string;
  idlist: string[];
  translationset: unknown[];
  querytranslation: string;
  errorlist?: { phrasesnotfound?: string[]; fieldsnotfound?: string[] };
  warninglist?: {
    phrasesignored?: string[];
    quotedphrasesnotfound?: string[];
    outputmessages?: string[];
  };
}

/** One PubMed document summary from ESummary (only the fields this server reads). */
export interface EsummaryDocSum {
  uid: string;
  title?: string;
  /** Publication date as printed, e.g. "2021 Aug". */
  pubdate?: string;
  /** Sortable publication date, e.g. "2021/08/26 00:00". */
  sortpubdate?: string;
  /** Journal abbreviation, e.g. "N Engl J Med". */
  source?: string;
  error?: string;
}

export interface ElinkResponse {
  header?: { type: string; version: string };
  linksets: ElinkLinkset[];
}

export interface ElinkLinkset {
  dbfrom: string;
  ids: string[];
  linksetdbs?: ElinkLinksetDb[];
  idurllist?: unknown[];
}

export interface ElinkLinksetDb {
  dbto: string;
  linkname: string;
  links: Array<{ id: string; score?: string } | string>;
}

export interface CitationInput {
  journal: string;
  year: number;
  volume: string;
  first_page: string;
  author: string;
  key: string;
}

export interface IdConvResponse {
  status: string;
  'response-date': string;
  request: {
    warnings: string[];
    format: string;
    idtype: string;
    ids: string[];
    email: string;
    tool: string;
    echo: string;
    versions: string;
    showaiid: string;
  };
  records: Array<{
    pmid?: string;
    pmcid?: string;
    doi?: string;
    'requested-id': string;
    errmsg?: string;
    [key: string]: string | undefined;
  }>;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function wrapAxiosError(err: unknown, operation: string, apiKey: string | undefined): Error {
  if (err instanceof NcbiApiError || err instanceof NcbiNetworkError) {
    return err;
  }
  if (axios.isAxiosError(err)) {
    const status = err.response?.status;
    if (status !== undefined) {
      const body = describeResponseBody(err.response?.data);
      const message = redactApiKey(body || err.message, apiKey);
      return new NcbiApiError(
        `NCBI ${operation} returned HTTP ${status}: ${message}`,
        status
      );
    }
    // The AxiosError is not kept as the cause: its config holds the API key.
    return new NcbiNetworkError(
      `Network error during NCBI ${operation}: ${redactApiKey(err.message, apiKey)}`
    );
  }
  if (err instanceof Error) return err;
  return new Error(`Unknown error during NCBI ${operation}`);
}

/**
 * Pull esearchresult out of an ESearch response. When its search backend
 * fails, NCBI can answer HTTP 200 with only `esearchresult.ERROR` and no
 * idlist; report that message instead of returning a result without IDs.
 */
function parseEsearchResult(data: unknown, apiKey: string | undefined): EsearchResult {
  const result = (data as { esearchresult?: Partial<EsearchResult> & { ERROR?: unknown } } | null)
    ?.esearchresult;
  if (typeof result?.ERROR === 'string' && result.ERROR) {
    throw new NcbiApiError(`NCBI esearch returned an error: ${redactApiKey(result.ERROR, apiKey)}`);
  }
  if (!Array.isArray(result?.idlist)) {
    throw new NcbiParseError(
      `NCBI esearch response has no idlist: ${redactApiKey(describeResponseBody(data), apiKey)}`
    );
  }
  return result as EsearchResult;
}

/**
 * Pull the summaries out of an ESummary response. A request-level failure
 * comes back as HTTP 200 with `error` and no `result`.
 */
function parseEsummaryResult(
  data: unknown,
  apiKey: string | undefined
): Record<string, EsummaryDocSum> {
  const body = data as { result?: Record<string, unknown>; error?: unknown } | null;
  if (typeof body?.error === 'string' && body.error) {
    throw new NcbiApiError(`NCBI esummary returned an error: ${redactApiKey(body.error, apiKey)}`);
  }
  const result = body?.result;
  if (typeof result !== 'object' || result === null || !Array.isArray(result.uids)) {
    throw new NcbiParseError(
      `NCBI esummary response has no result: ${redactApiKey(describeResponseBody(data), apiKey)}`
    );
  }
  const summaries: Record<string, EsummaryDocSum> = {};
  for (const [uid, value] of Object.entries(result)) {
    if (uid !== 'uids' && typeof value === 'object' && value !== null) {
      summaries[uid] = value as EsummaryDocSum;
    }
  }
  return summaries;
}

const MAX_ERROR_BODY_LENGTH = 300;

/** Render an error response body (JSON object, string, or buffer) as readable text. */
function describeResponseBody(data: unknown): string {
  if (data === undefined || data === null) return '';
  let text: string;
  if (typeof data === 'string') {
    text = data;
  } else if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
    text = Buffer.from(data as ArrayBuffer).toString('utf8');
  } else {
    try {
      text = JSON.stringify(data);
    } catch {
      text = String(data);
    }
  }
  text = text.trim();
  return text.length > MAX_ERROR_BODY_LENGTH
    ? `${text.slice(0, MAX_ERROR_BODY_LENGTH)}…`
    : text;
}

function isRetryable(err: unknown): boolean {
  return axios.isAxiosError(err) && RETRYABLE_STATUSES.has(err.response?.status ?? 0);
}

/** Honor a numeric Retry-After header (seconds, capped); otherwise back off linearly. */
function retryDelayMs(err: unknown, attempt: number): number {
  const fallback = RETRY_BACKOFF_MS * (attempt + 1);
  if (!axios.isAxiosError(err)) return fallback;
  const headers = err.response?.headers as Record<string, unknown> | undefined;
  const seconds = Number(headers?.['retry-after']);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(seconds * 1000, 10_000);
  }
  return fallback;
}

/**
 * Refuse a redirect that leaves NCBI or drops HTTPS. The API key travels in
 * the query string, which redirects keep (the ID Converter redirects to
 * pmc.ncbi.nlm.nih.gov with the query intact). Checks href rather than
 * hostname, which axios rewrites to the proxy's when a proxy is configured.
 */
function refuseRedirectOffNcbi(options: Record<string, unknown>): void {
  const target = new URL(String(options.href));
  const onNcbi =
    target.hostname === 'ncbi.nlm.nih.gov' || target.hostname.endsWith('.ncbi.nlm.nih.gov');
  if (target.protocol !== 'https:' || !onNcbi) {
    throw new Error(`refused redirect to ${target.protocol}//${target.host}`);
  }
}

/** "|" separates ECitMatch fields and "\r" separates citations, so neither may appear in a field. */
function bdataField(value: string | number): string {
  return String(value).replace(/[|\r\n]+/g, ' ');
}

function looksLikeHtml(text: string): boolean {
  return /^\s*(?:<!doctype\s+html|<html\b)/i.test(text);
}

function sanitizeIdConvResponse(
  response: IdConvResponse,
  apiKey: string | undefined
): IdConvResponse {
  return {
    ...response,
    request: {
      ...response.request,
      echo: redactApiKey(response.request.echo, apiKey),
    },
    records: response.records.map((record) => ({
      ...record,
      ...(record.pmid !== undefined ? { pmid: String(record.pmid) } : {}),
      ...(record.pmcid !== undefined ? { pmcid: String(record.pmcid) } : {}),
      ...(record.doi !== undefined ? { doi: String(record.doi) } : {}),
      ...(record['requested-id'] !== undefined
        ? { 'requested-id': String(record['requested-id']) }
        : {}),
    })),
  };
}

function redactApiKey(value: string, apiKey: string | undefined): string {
  // NCBI echoes the key both as a query param and as "api-key" in JSON error bodies.
  const redacted = value
    .replace(/(^|[?&])(api_key=)[^&\s]+/gi, '$1$2<redacted>')
    .replace(/("api[-_]key"\s*:\s*")[^"]*/gi, '$1<redacted>');
  // Any other echo of the key, such as one in an HTML-escaped URL.
  return apiKey ? redacted.split(apiKey).join('<redacted>') : redacted;
}
