#!/usr/bin/env node
/**
 * PubMed MCP Server — entrypoint.
 *
 * Transport is selected at startup based on environment:
 *
 *   STDIO mode (default):
 *     Used by local MCP clients that launch the server as a subprocess
 *     (Claude Desktop, Claude Code, Codex).
 *     Start with:  node dist/index.js
 *
 *   HTTP mode (Cloud Run / remote deployment):
 *     Activated when the PORT environment variable is set.
 *     Starts an Express server (see http.ts) that handles Streamable HTTP
 *     transport at /mcp.
 *     Used by remote clients: Claude custom connectors and the Anthropic API
 *     MCP connector, which can only reach servers over HTTP.
 *     /mcp requires an OAuth 2.0 Bearer token (see auth.ts); /health and
 *     /.well-known/oauth-protected-resource are public.
 *     Cloud Run injects PORT=8080 automatically.
 *     Start with:  PORT=8080 node dist/index.js  (plus the OAuth variables)
 *
 * Environment variables:
 *   NCBI_API_KEY     — NCBI API key; raises rate limit from 3 → 8 req/s
 *                      Register free at https://www.ncbi.nlm.nih.gov/account/
 *   PORT             — When set, enables HTTP mode on the specified port.
 *   OAUTH_ISSUER, OAUTH_JWKS_URL, MCP_RESOURCE_URL, ALLOWED_SUBJECTS
 *                    — Required in HTTP mode; startup fails without them.
 *                      See auth.ts.
 */

// Load the .env file in the package root (the repository root in a source
// checkout) if present. Silently skipped in production where env vars are
// injected by the runtime (Cloud Run, Docker --env, etc.). Never read from the
// current directory: MCP clients start the server in whatever project is
// open, and a .env there could otherwise set PORT (switching to HTTP mode) or
// HTTPS_PROXY with NODE_TLS_REJECT_UNAUTHORIZED=0, letting a proxy read the
// API key and alter NCBI responses. Variables already set in the environment
// take precedence.
// quiet: dotenv >=17 logs to stdout by default, which corrupts the stdio
// JSON-RPC stream.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadDotenv } from 'dotenv';
loadDotenv({
  path: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.env'),
  quiet: true,
});

import { createServer } from './server.js';
import { NcbiClient } from './pubmed/client.js';

async function main(): Promise<void> {
  const port = process.env.PORT ? parseInt(process.env.PORT, 10) : undefined;

  if (port !== undefined) {
    await startHttpServer(port);
  } else {
    await startStdioServer();
  }
}

// ── HTTP mode (Cloud Run) ──────────────────────────────────────────────────

// One NCBI client for the whole process. HTTP mode creates an MCP server per
// request, and passing them all this client makes its rate limiter span
// concurrent requests instead of restarting with each one. Must be created
// after loadDotenv() so that it reads NCBI_API_KEY from .env.
const sharedNcbiClient = new NcbiClient();

async function startHttpServer(port: number): Promise<void> {
  // Imported only in HTTP mode: auth.ts requires the OAuth variables.
  const { createHttpApp } = await import('./http.js');
  const app = createHttpApp(sharedNcbiClient);

  const httpServer = app.listen(port, () => {
    process.stderr.write(`PubMed MCP server running on HTTP port ${port}\n`);
    process.stderr.write(`  MCP endpoint : http://localhost:${port}/mcp\n`);
    process.stderr.write(`  Health check : http://localhost:${port}/health\n`);
    // Importing http.js has already checked that OAUTH_ISSUER is set.
    process.stderr.write(
      `  Auth         : OAuth 2.0 (issuer: ${process.env.OAUTH_ISSUER}) — Bearer required on /mcp\n`,
    );
  });

  const shutdown = (): void => {
    process.stderr.write('Shutting down PubMed MCP server\n');
    httpServer.close(() => process.exit(0));
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

// ── Stdio mode (local / Claude Desktop) ───────────────────────────────────

async function startStdioServer(): Promise<void> {
  const { serveStdio } = await import('@modelcontextprotocol/server/stdio');

  // serveStdio reads the client's first message to choose the protocol
  // revision (2026-07-28, or 2025-11-25 and earlier), then creates the server.
  serveStdio(() => createServer(sharedNcbiClient), {
    onerror: (err) => process.stderr.write(`[stdio] ${String(err)}\n`),
  });

  process.stderr.write('PubMed MCP server running on stdio\n');

  const shutdown = (): void => {
    process.stderr.write('Shutting down PubMed MCP server\n');
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

// ──────────────────────────────────────────────────────────────────────────

main().catch((err) => {
  process.stderr.write(`Fatal error: ${String(err)}\n`);
  process.exit(1);
});
