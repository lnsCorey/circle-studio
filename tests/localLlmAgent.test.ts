import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PersonaManager } from '../electron/services/personaManager';
import { WebringMcpServer } from '../electron/mcp/mcpServer';
import {
  generateToolsmithScript,
  listLocalLlmModels,
  LocalLlmConfigStore,
  mcpToolsToOpenAiTools,
  parseGeneratedToolsmithResponse,
  probeLocalLlmProviders,
  runLocalLlmAgentTurn,
  validateLlmBaseUrl,
} from '../electron/services/localLlmAgent';

function mockJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Local LLM Agent Bridge (Ollama / LM Studio / OpenAI-compatible)', () => {
  let tmpDir: string;
  let pm: PersonaManager;
  let mcp: WebringMcpServer;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-local-llm-'));
    pm = new PersonaManager(tmpDir);
    mcp = new WebringMcpServer(pm, tmpDir);
    mcp.setReadOnlyMode(false);
  });

  afterEach(() => {
    pm.closeAll();
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Windows may briefly hold sqlite file
    }
  });

  it('enforces loopback-only URLs by default and blocks unsafe schemes', () => {
    expect(validateLlmBaseUrl('http://127.0.0.1:11434/v1/', false)).toBe('http://127.0.0.1:11434/v1');
    expect(validateLlmBaseUrl('http://localhost:1234/v1', false)).toBe('http://localhost:1234/v1');
    expect(() => validateLlmBaseUrl('https://remote.example/v1', false)).toThrow(/non-loopback/i);
    expect(() => validateLlmBaseUrl('file:///etc/passwd', true)).toThrow(/http:\/\/ or https:\/\//i);
    expect(validateLlmBaseUrl('https://lan-gpu.local/v1', true)).toBe('https://lan-gpu.local/v1');
  });

  it('persists and reloads LocalLlmConfigStore settings', () => {
    const store = new LocalLlmConfigStore(tmpDir);
    expect(store.getConfig().provider).toBe('ollama');
    const saved = store.saveConfig({
      provider: 'lmstudio',
      baseUrl: 'http://127.0.0.1:1234/v1',
      model: 'qwen2.5-7b-instruct',
      maxToolSteps: 4,
    });
    expect(saved.provider).toBe('lmstudio');
    expect(saved.model).toBe('qwen2.5-7b-instruct');
    expect(store.getConfig().maxToolSteps).toBe(4);
  });

  it('auto-detects local providers and lists OpenAI-compatible models', async () => {
    const mockFetch = (async (url: string | URL) => {
      const s = String(url);
      if (s.includes(':11434/v1/models')) {
        return mockJsonResponse({ data: [{ id: 'qwen2.5:7b' }, { id: 'llama3.1:8b' }] });
      }
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;

    const models = await listLocalLlmModels('http://127.0.0.1:11434/v1', { fetchImpl: mockFetch });
    expect(models).toEqual(['qwen2.5:7b', 'llama3.1:8b']);

    const probes = await probeLocalLlmProviders(mockFetch);
    expect(probes.find((p) => p.provider === 'ollama')?.reachable).toBe(true);
    expect(probes.find((p) => p.provider === 'ollama')?.models).toEqual(['qwen2.5:7b', 'llama3.1:8b']);
    expect(probes.find((p) => p.provider === 'lmstudio')?.reachable).toBe(false);
  });

  it('executes safe read/local-write tools through MCP, queues outward tools for approval, and blocks non-curated tools', async () => {
    let turn = 0;
    const mockFetch = (async () => {
      turn++;
      if (turn === 1) {
        return mockJsonResponse({
          choices: [
            {
              message: {
                role: 'assistant',
                content: null,
                tool_calls: [
                  {
                    id: 'call_1',
                    type: 'function',
                    function: {
                      name: 'webring_create_post',
                      arguments: JSON.stringify({
                        title: 'Queued from Local LLM',
                        commentary: 'Drafted locally by Ollama.',
                        tags: ['local-ai'],
                      }),
                    },
                  },
                  {
                    id: 'call_2',
                    type: 'function',
                    function: {
                      name: 'webring_publish',
                      arguments: JSON.stringify({ destination: 'github' }),
                    },
                  },
                  {
                    id: 'call_3',
                    type: 'function',
                    function: {
                      name: 'webring_rotate_keys',
                      arguments: '{}',
                    },
                  },
                ],
              },
            },
          ],
        });
      }
      return mockJsonResponse({
        choices: [
          {
            message: {
              role: 'assistant',
              content: 'I drafted your post locally and queued publishing for your approval in Studio.',
            },
          },
        ],
      });
    }) as unknown as typeof fetch;

    const cfg = {
      provider: 'ollama' as const,
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'qwen2.5:7b',
      allowNonLoopback: false,
      maxToolSteps: 4,
      temperature: 0.2,
      hasApiKey: false,
    };

    const result = await runLocalLlmAgentTurn(mcp, cfg, {
      userMessage: 'Draft a post and publish it',
      fetchImpl: mockFetch,
    });

    expect(result.ok).toBe(true);
    expect(result.reply).toContain('drafted your post');
    expect(result.toolTraces).toHaveLength(3);

    // 1. Local-write post succeeded and is stored in SQLite
    expect(result.toolTraces[0].name).toBe('webring_create_post');
    expect(result.toolTraces[0].ok).toBe(true);
    const items = pm.getActiveContext().db.getItems();
    expect(items.some((i) => i.title === 'Queued from Local LLM')).toBe(true);

    // 2. Outward publish was NOT executed — queued in Pending Approvals
    expect(result.toolTraces[1].name).toBe('webring_publish');
    expect(result.toolTraces[1].pendingApproval).toBe(true);
    expect(result.pendingApprovalsTriggered).toBe(1);
    expect(mcp.listPendingApprovals().some((a) => a.toolName === 'webring_publish')).toBe(true);

    // 3. Non-curated dangerous tool (key rotation) was refused before reaching MCP
    expect(result.toolTraces[2].name).toBe('webring_rotate_keys');
    expect(result.toolTraces[2].ok).toBe(false);
    expect(result.toolTraces[2].summary).toContain('not enabled');
  });

  it('generates and validates a Toolsmith script draft from a local LLM response', async () => {
    const mockFetch = (async () =>
      mockJsonResponse({
        choices: [
          {
            message: {
              role: 'assistant',
              content:
                '```json\n' +
                JSON.stringify({
                  name: 'Recipe Index',
                  description: 'Builds a static recipe page',
                  capabilities: ['read:own-items', 'emit:static-block', 'invalid:cap'],
                  input: { tag: 'recipe' },
                  code: 'const items = studio.getOwnItems({ tag: input.tag }); return items.length;',
                }) +
                '\n```',
            },
          },
        ],
      })) as unknown as typeof fetch;

    const draft = await generateToolsmithScript(
      {
        provider: 'ollama',
        baseUrl: 'http://127.0.0.1:11434/v1',
        model: 'qwen2.5:7b',
        allowNonLoopback: false,
        maxToolSteps: 4,
        temperature: 0.2,
        hasApiKey: false,
      },
      'Build a recipe index page',
      { fetchImpl: mockFetch }
    );

    expect(draft.name).toBe('Recipe Index');
    expect(draft.capabilities).toEqual(['read:own-items', 'emit:static-block']);
    expect(draft.code).toContain('studio.getOwnItems');
    expect(JSON.parse(draft.inputJson)).toEqual({ tag: 'recipe' });
  });

  it('parses two-block ```json + ```js responses with <think> tags and falls back cleanly on standalone ```js', () => {
    const twoBlock = [
      '<think>Let me think about how to build this...</think>',
      '```json',
      '{"name": "Book Club", "description": "Lists books", "capabilities": ["read:own-items", "emit:static-block"], "input": {"tag": "books"}}',
      '```',
      '```js',
      'const items = studio.getOwnItems({ tag: input.tag });',
      'studio.emitStaticBlock({ id: "books", title: "Books", placement: "page", markdown: "Hello\\nWorld" });',
      'return { count: items.length };',
      '```',
    ].join('\n');

    const parsed = parseGeneratedToolsmithResponse(twoBlock, 'fallback');
    expect(parsed.name).toBe('Book Club');
    expect(parsed.capabilities).toEqual(['read:own-items', 'emit:static-block']);
    expect(parsed.code).toContain('studio.emitStaticBlock');

    // Fallback: model only returned a JS fence without JSON metadata -> capabilities inferred automatically
    const jsOnly = 'Here you go:\n```javascript\nconst f = studio.getFriendsFeed({ days: 7 });\nstudio.emitMemoryNote({ title: "Digest", body: String(f.length), tags: [] });\nreturn f.length;\n```';
    const inferred = parseGeneratedToolsmithResponse(jsOnly, 'Weekly friend digest');
    expect(inferred.capabilities).toEqual(['read:friends-feed', 'write:memory-note']);
    expect(inferred.description).toBe('Weekly friend digest');
  });

  it('keeps compacted OpenAI tool schemas well under a 4096-token local context budget', () => {
    const compactTools = mcpToolsToOpenAiTools(mcp.getTools());
    const serialized = JSON.stringify(compactTools);
    expect(compactTools.length).toBeGreaterThanOrEqual(10);
    expect(serialized).not.toContain('"personaId"');
    // ~4 chars/token -> < 6,500 chars is ~1,600 tokens max, leaving >2,400 tokens free in a 4096-ctx model
    expect(serialized.length).toBeLessThan(6500);
  });
});
