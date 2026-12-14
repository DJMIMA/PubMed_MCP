/**
 * OAuth 2.0 resource-server enforcement for HTTP mode.
 *
 * The MCP server acts as an OAuth 2.0 *resource server* (RFC 9728 /
 * MCP authorization spec 2025-06-18). An external authorization server, chosen
 * with the environment variables below, handles login and issues signed JWT
 * access tokens. Nothing here is specific to one provider; the README uses
 * WorkOS AuthKit as its example. This module:
 *
 *   1. Advertises the authorization server via Protected Resource Metadata at
 *      /.well-known/oauth-protected-resource
 *   2. Validates the Bearer JWT on every /mcp request against the provider's
 *      JWKS (signature, issuer, audience, expiry).
 *   3. Restricts access to an allowlist of token subjects — since DCR lets
 *      anyone register a client, this is what makes the server *yours only*.
 *      The allowlist is required, so a missing value cannot open the server
 *      to everyone who can sign in to the authorization server.
 *
 * Required environment variables (copy issuer/jwks from the provider's
 *   https://<your-auth-server>/.well-known/oauth-authorization-server ):
 *   OAUTH_ISSUER      — `issuer` from that document
 *   OAUTH_JWKS_URL    — `jwks_uri` from that document
 *   MCP_RESOURCE_URL  — public URL of this server's MCP endpoint, exactly as
 *                       clients connect to it (e.g.
 *                       https://pubmed-mcp-PROJECT_NUMBER.asia-northeast1.run.app/mcp);
 *                       used as the expected token `aud` and as the resource
 *                       identifier
 *   ALLOWED_SUBJECTS  — comma-separated token `sub` values (user IDs) permitted
 *                       to connect. To find your own id, deploy with a
 *                       placeholder value first: rejected subjects are logged
 *                       as "[auth] forbidden subject: <sub>". Then set the real
 *                       value with `gcloud run services update --update-env-vars`.
 */

import type { Request, Response, NextFunction } from 'express';
import { createRemoteJWKSet, jwtVerify } from 'jose';

const ISSUER = requireEnv('OAUTH_ISSUER');
const JWKS_URL = requireEnv('OAUTH_JWKS_URL');
const RESOURCE = requireEnv('MCP_RESOURCE_URL');

const ALLOWED_SUBJECTS = requireEnv('ALLOWED_SUBJECTS')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
if (ALLOWED_SUBJECTS.length === 0) {
  throw new Error('ALLOWED_SUBJECTS must list at least one token subject');
}

// Metadata lives at the well-known path on the same origin as the resource.
const RESOURCE_METADATA_URL = `${originOf(RESOURCE)}/.well-known/oauth-protected-resource`;

const jwks = createRemoteJWKSet(new URL(JWKS_URL));

// ── Protected Resource Metadata (RFC 9728) ──────────────────────────────────

/** Tells the client which authorization server to use for this resource. */
export function protectedResourceMetadata(_req: Request, res: Response): void {
  res.json({
    resource: RESOURCE,
    authorization_servers: [ISSUER],
    bearer_methods_supported: ['header'],
  });
}

// ── Bearer token enforcement ────────────────────────────────────────────────

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    unauthorized(res, 'missing_token');
    return;
  }

  const token = header.slice('Bearer '.length).trim();
  let subject: string;
  try {
    const { payload } = await jwtVerify(token, jwks, {
      issuer: ISSUER,
      audience: RESOURCE,
      // jose checks exp only when present; a token without it would never expire.
      requiredClaims: ['exp', 'sub'],
    });
    subject = String(payload.sub);
  } catch (err) {
    process.stderr.write(`[auth] token rejected: ${String(err)}\n`);
    unauthorized(res, 'invalid_token');
    return;
  }

  if (!ALLOWED_SUBJECTS.includes(subject)) {
    // Valid token, but not you. Log the subject so you can allowlist yourself.
    process.stderr.write(`[auth] forbidden subject: ${subject}\n`);
    res.status(403).json({ error: 'forbidden' });
    return;
  }

  next();
}

// ── Helpers ─────────────────────────────────────────────────────────────────

/** 401 with the RFC 9728 pointer so the client can discover how to authorize. */
function unauthorized(res: Response, error: string): void {
  res.setHeader(
    'WWW-Authenticate',
    `Bearer resource_metadata="${RESOURCE_METADATA_URL}", error="${error}"`,
  );
  res.status(401).json({ error });
}

function originOf(url: string): string {
  return new URL(url).origin;
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}
