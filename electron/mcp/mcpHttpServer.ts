import * as http from 'http';
import * as fs from 'fs';
import * as crypto from 'crypto';
import { WebringMcpServer, JsonRpcRequest, McpAuthScope } from './mcpServer';
import { KeyCipher, openSecret, sealSecret } from '../security/keyVault';
import { WorkspaceScopedMcpTokenSummary } from '../../src/shared/schema';

export interface McpHttpServerStatus {
  running: boolean;
  port: number;
  endpointUrl: string;
  sseUrl: string;
  toolCount: number;
  resourceCount: number;
  promptCount: number;
  /**
   * The access token, sent as `Authorization: Bearer <token>` (never in a URL, where it would end
   * up in logs and history). Left out of /mcp/health.
   */
  accessToken?: string;
  /** Non-secret summaries of any workspace-scoped MCP tokens. */
  workspaceTokens?: WorkspaceScopedMcpTokenSummary[];
}

export interface McpHttpServerOptions {
  /** JSON file that keeps the port and access token stable across restarts. */
  settingsPath?: string;
  /** OS keychain cipher for sealing workspace-scoped tokens at rest. */
  keyCipher?: KeyCipher;
}

interface StoredWorkspaceTokenRecord {
  id: string;
  workspaceId: string;
  label: string;
  /** Sealed via KeyCipher when available (`enc:v1:...`), else plaintext inside mode-0600 file. */
  token: string;
  tokenHint: string;
  createdAt: string;
}

interface StoredHttpSettings {
  port?: number;
  token: string;
  workspaceTokens?: StoredWorkspaceTokenRecord[];
}

/**
 * Loopback-only (127.0.0.1) HTTP & SSE MCP Server for Circle Studio.
 * Allows local AI agents and automation tools to connect to the live running
 * Circle Studio instance over Streamable HTTP (`POST /mcp`) or SSE (`GET /mcp/sse`).
 */
export class McpHttpServer {
  private server: http.Server | null = null;
  private port = 0;
  private sseClients = new Set<http.ServerResponse>();
  private settings: StoredHttpSettings;

  constructor(private mcpServer: WebringMcpServer, private options: McpHttpServerOptions = {}) {
    this.settings = this.loadSettings();
  }

  private loadSettings(): StoredHttpSettings {
    const { settingsPath } = this.options;
    if (settingsPath && fs.existsSync(settingsPath)) {
      try {
        const stored = JSON.parse(fs.readFileSync(settingsPath, 'utf8')) as Partial<StoredHttpSettings> & {
          projectTokens?: Array<Partial<StoredWorkspaceTokenRecord> & { projectId?: string }>;
        };
        if (typeof stored.token === 'string' && stored.token.length >= 32) {
          const rawTokens = Array.isArray(stored.workspaceTokens)
            ? stored.workspaceTokens
            : Array.isArray(stored.projectTokens)
              ? stored.projectTokens.map((t) => ({ ...t, workspaceId: t.workspaceId || t.projectId }))
              : [];
          const workspaceTokens = rawTokens.filter(
            (t): t is StoredWorkspaceTokenRecord =>
              Boolean(
                t &&
                  typeof t.id === 'string' &&
                  typeof t.workspaceId === 'string' &&
                  typeof t.token === 'string' &&
                  t.token.length >= 16
              )
          );
          return {
            token: stored.token,
            port: typeof stored.port === 'number' ? stored.port : undefined,
            workspaceTokens,
          };
        }
      } catch {
        // Regenerate below
      }
    }
    return { token: crypto.randomBytes(32).toString('hex'), workspaceTokens: [] };
  }

  public listWorkspaceTokens(workspaceId?: string): WorkspaceScopedMcpTokenSummary[] {
    const all = this.settings.workspaceTokens || [];
    const filtered = workspaceId ? all.filter((t) => t.workspaceId === workspaceId) : all;
    return filtered.map((t) => ({
      id: t.id,
      workspaceId: t.workspaceId,
      label: t.label,
      createdAt: t.createdAt,
      tokenHint: t.tokenHint,
    }));
  }

  public createWorkspaceToken(
    workspaceId: string,
    label?: string
  ): { summary: WorkspaceScopedMcpTokenSummary; accessToken: string } {
    const wid = String(workspaceId || '').trim();
    if (!wid) throw new Error('workspaceId is required.');
    const rawToken = crypto.randomBytes(32).toString('hex');
    const id = `wtok-${crypto.randomBytes(4).toString('hex')}`;
    const createdAt = new Date().toISOString();
    const tokenHint = `${rawToken.slice(0, 6)}…${rawToken.slice(-4)}`;
    const sealed = sealSecret(rawToken, this.options.keyCipher);
    const record: StoredWorkspaceTokenRecord = {
      id,
      workspaceId: wid,
      label: (label || '').trim().slice(0, 80) || 'Workspace Agent Token',
      token: sealed,
      tokenHint,
      createdAt,
    };
    if (!this.settings.workspaceTokens) this.settings.workspaceTokens = [];
    this.settings.workspaceTokens.push(record);
    this.saveSettings();
    return {
      summary: { id, workspaceId: wid, label: record.label, createdAt, tokenHint },
      accessToken: rawToken,
    };
  }

  public revokeWorkspaceToken(tokenId: string): boolean {
    if (!this.settings.workspaceTokens) return false;
    const before = this.settings.workspaceTokens.length;
    this.settings.workspaceTokens = this.settings.workspaceTokens.filter((t) => t.id !== tokenId);
    if (this.settings.workspaceTokens.length !== before) {
      this.saveSettings();
      return true;
    }
    return false;
  }

  public revokeTokensForWorkspace(workspaceId: string): number {
    if (!this.settings.workspaceTokens) return 0;
    const before = this.settings.workspaceTokens.length;
    this.settings.workspaceTokens = this.settings.workspaceTokens.filter((t) => t.workspaceId !== workspaceId);
    const removed = before - this.settings.workspaceTokens.length;
    if (removed > 0) this.saveSettings();
    return removed;
  }

  private saveSettings(): void {
    if (!this.options.settingsPath) return;
    fs.writeFileSync(this.options.settingsPath, JSON.stringify(this.settings, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
  }

  /**
   * Starts on `preferredPort`, or else the port used last time (so agent configs keep working
   * across restarts), falling back to a random free port if that one is taken.
   */
  public async start(preferredPort = 0): Promise<McpHttpServerStatus> {
    if (this.server && this.port > 0) {
      return this.getStatus();
    }

    const firstChoice = preferredPort || this.settings.port || 0;
    try {
      await this.listen(firstChoice);
    } catch (err) {
      if (firstChoice === 0) throw err;
      await this.listen(0);
    }
    this.settings.port = this.port;
    this.saveSettings();
    return this.getStatus();
  }

  private listen(port: number): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const srv = http.createServer(async (req, res) => {
        const urlObj = new URL(req.url || '/', `http://127.0.0.1:${this.port || 80}`);
        const origin = req.headers.origin;
        const authScope = this.resolveAuthScope(req);
        const hasToken = authScope !== null;

        // A CORS preflight can't carry the Authorization header: answer it (it reveals nothing)
        // so browser-context clients can send the real request, which still needs the token
        if (req.method === 'OPTIONS' && origin !== undefined) {
          const host = (req.headers.host || '').toLowerCase();
          if (host !== `127.0.0.1:${this.port}` && host !== `localhost:${this.port}`) {
            res.writeHead(403);
            res.end();
            return;
          }
          res.writeHead(204, {
            'Access-Control-Allow-Origin': origin,
            Vary: 'Origin',
            'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type, Accept, Authorization',
          });
          res.end();
          return;
        }

        // Loopback alone doesn't stop web pages open in the user's browser, so browser-style
        // traffic is refused unless it carries the access token (which pages can't know):
        // no Origin, a loopback Host (blocks DNS rebinding), and JSON-only POSTs (blocks
        // preflight-free "simple" requests).
        const rejection = this.rejectNonAgentRequest(req, hasToken);
        if (rejection) {
          res.writeHead(rejection.status, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: rejection.message }));
          return;
        }

        // Token-holding clients that run in a browser context (e.g. Electron renderers) need CORS
        if (hasToken && origin !== undefined) {
          res.setHeader('Access-Control-Allow-Origin', origin);
          res.setHeader('Vary', 'Origin');
          res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
          res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept, Authorization');
        }

        // 1. Health & Metadata Check
        if (req.method === 'GET' && urlObj.pathname === '/mcp/health') {
          const { accessToken: _token, ...publicStatus } = this.getStatus();
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(publicStatus, null, 2));
          return;
        }

        // 2. SSE Endpoint (`GET /mcp/sse`)
        if (req.method === 'GET' && urlObj.pathname === '/mcp/sse') {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          });
          // The client sends its Authorization header with each message too
          const messageUrl = `http://127.0.0.1:${this.port}/mcp/message`;
          res.write(`event: endpoint\ndata: ${messageUrl}\n\n`);
          this.sseClients.add(res);
          req.on('close', () => {
            this.sseClients.delete(res);
          });
          return;
        }

        // 3. Streamable HTTP JSON-RPC (`POST /mcp` or `POST /mcp/message`)
        if (
          req.method === 'POST' &&
          (urlObj.pathname === '/mcp' || urlObj.pathname === '/mcp/message')
        ) {
          try {
            const rawBody = await this.readRequestBody(req);
            const parsed = JSON.parse(rawBody);

            if (Array.isArray(parsed)) {
              const responses = [];
              for (const item of parsed) {
                const r = await this.mcpServer.handleJsonRpc(item as JsonRpcRequest, authScope || undefined);
                if (r) responses.push(r);
              }
              res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify(responses));
              return;
            }

            const rpcResponse = await this.mcpServer.handleJsonRpc(
              parsed as JsonRpcRequest,
              authScope || undefined
            );

            // Also broadcast over SSE if an SSE client is listening on /mcp/message
            if (urlObj.pathname === '/mcp/message' && rpcResponse) {
              const ssePayload = `event: message\ndata: ${JSON.stringify(rpcResponse)}\n\n`;
              for (const client of this.sseClients) {
                client.write(ssePayload);
              }
            }

            if (!rpcResponse) {
              res.writeHead(202);
              res.end();
              return;
            }

            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify(rpcResponse));
            return;
          } catch (err: unknown) {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(
              JSON.stringify({
                jsonrpc: '2.0',
                id: null,
                error: {
                  code: -32700,
                  message: err instanceof Error ? err.message : 'Invalid JSON-RPC payload',
                },
              })
            );
            return;
          }
        }

        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Not Found. Use POST /mcp for MCP JSON-RPC 2.0.' }));
      });

      srv.on('error', reject);
      srv.listen(port, '127.0.0.1', () => {
        const addr = srv.address();
        if (addr && typeof addr === 'object') {
          this.port = addr.port;
        }
        this.server = srv;
        resolve();
      });
    });
  }

  /**
   * The token comes only in `Authorization: Bearer <token>`. A `?token=` in the URL isn't
   * accepted: URLs end up in logs, shell history and process lists.
   * Returns `{ scope: 'global' }` for the app-wide token, `{ scope: 'project', projectId, tokenId }`
   * for a project-scoped token, or `null` if invalid.
   */
  public resolveBearerToken(authHeader?: string): McpAuthScope | null {
    const supplied = /^Bearer\s+(.+)$/i.exec(authHeader || '')?.[1]?.trim() || '';
    if (!supplied) return null;
    const given = Buffer.from(supplied);

    const expectedGlobal = Buffer.from(this.settings.token);
    if (given.length === expectedGlobal.length && crypto.timingSafeEqual(given, expectedGlobal)) {
      return { scope: 'global' };
    }

    for (const wt of this.settings.workspaceTokens || []) {
      try {
        const plain = openSecret(wt.token, this.options.keyCipher);
        const expected = Buffer.from(plain);
        if (given.length === expected.length && crypto.timingSafeEqual(given, expected)) {
          return { scope: 'workspace', workspaceId: wt.workspaceId, tokenId: wt.id };
        }
      } catch {
        // Skip unreadable sealed token
      }
    }
    return null;
  }

  private resolveAuthScope(req: http.IncomingMessage): McpAuthScope | null {
    return this.resolveBearerToken(req.headers.authorization);
  }

  private rejectNonAgentRequest(
    req: http.IncomingMessage,
    hasToken: boolean
  ): { status: number; message: string } | null {
    const host = (req.headers.host || '').toLowerCase();
    if (host !== `127.0.0.1:${this.port}` && host !== `localhost:${this.port}`) {
      return { status: 403, message: 'Host must be 127.0.0.1 or localhost.' };
    }
    const contentType = (req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (req.method === 'POST' && contentType !== 'application/json') {
      return { status: 415, message: 'Content-Type must be application/json.' };
    }
    if (!hasToken) {
      return {
        status: 401,
        message:
          'A valid access token is required as "Authorization: Bearer <token>" (see the MCP tab in Circle Studio). Tokens in the URL are not accepted.',
      };
    }
    return null;
  }

  private readRequestBody(req: http.IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      const maxBytes = 5 * 1024 * 1024;
      req.on('data', (chunk: Buffer) => {
        totalBytes += chunk.length;
        if (totalBytes > maxBytes) {
          reject(new Error('Request payload exceeds 5MB limit'));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
  }

  public getStatus(): McpHttpServerStatus {
    const running = Boolean(this.server && this.port > 0);
    return {
      running,
      port: this.port,
      endpointUrl: running ? `http://127.0.0.1:${this.port}/mcp` : '',
      sseUrl: running ? `http://127.0.0.1:${this.port}/mcp/sse` : '',
      accessToken: running ? this.settings.token : '',
      workspaceTokens: this.listWorkspaceTokens(),
      toolCount: this.mcpServer.getTools().length,
      resourceCount: this.mcpServer.getResources().length,
      promptCount: this.mcpServer.getPrompts().length,
    };
  }

  public async stop(): Promise<void> {
    for (const client of this.sseClients) {
      try {
        client.end();
      } catch {
        // Ignore
      }
    }
    this.sseClients.clear();
    if (!this.server) return;
    await new Promise<void>((resolve) => {
      this.server!.close(() => resolve());
      // Don't wait for idle keep-alive sockets to time out
      this.server!.closeAllConnections();
    });
    this.server = null;
    this.port = 0;
  }
}

