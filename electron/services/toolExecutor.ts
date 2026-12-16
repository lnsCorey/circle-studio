import { getQuickJS, type QuickJSContext, type QuickJSHandle } from 'quickjs-emscripten';
import type { StudioDatabase } from '../db/database';

/**
 * Explicit least-privilege capabilities a sandboxed user/LLM tool may request.
 * Private keys, OS keychain secrets, raw SQLite handles, filesystem paths, and
 * arbitrary network sockets are NEVER exposed to the QuickJS-WASM sandbox.
 */
export type ToolCapability =
  | 'read:profile'
  | 'read:own-items'
  | 'read:friends-feed'
  | 'write:memory-note'
  | 'write:draft-post'
  | 'emit:static-block';

export const ALL_TOOL_CAPABILITIES: readonly ToolCapability[] = [
  'read:profile',
  'read:own-items',
  'read:friends-feed',
  'write:memory-note',
  'write:draft-post',
  'emit:static-block',
] as const;

export function isValidToolCapability(value: unknown): value is ToolCapability {
  return typeof value === 'string' && (ALL_TOOL_CAPABILITIES as readonly string[]).includes(value);
}

export interface UserToolRecord {
  id: string;
  name: string;
  description: string;
  code: string;
  capabilities: ToolCapability[];
  createdAt: string;
  updatedAt: string;
  lastRunAt?: string;
}

export interface EmittedMemoryNote {
  title: string;
  body: string;
  tags: string[];
}

export interface EmittedDraftPost {
  title: string;
  commentary: string;
  tags: string[];
}

export interface EmittedStaticBlock {
  id: string;
  title: string;
  markdown: string;
  placement: 'profile' | 'page';
}

export interface AppliedStaticBlock {
  id: string;
  placement: 'profile' | 'page';
  target: string;
}

export interface ToolExecutionOptions {
  code: string;
  capabilities: ToolCapability[];
  input?: Record<string, unknown>;
  /** Optional saved tool ID for provenance when persisting static pages. */
  toolId?: string;
  /** Hard execution timeout in ms (default 3000, max 10000). */
  timeoutMs?: number;
  /** Hard WASM heap limit in bytes (default 32 MB). */
  memoryLimitBytes?: number;
  /** If true, persist emitted memory notes directly into SQLite (default false: dry-run/preview). */
  applyMemoryNotes?: boolean;
  /** If true, apply emitted static blocks to profile layout widgets or standalone /pages/<slug>/index.html pages (default false: preview). */
  applyStaticBlocks?: boolean;
}

export interface ToolExecutionResult {
  ok: boolean;
  value?: unknown;
  logs: string[];
  emittedNotes: EmittedMemoryNote[];
  emittedDrafts: EmittedDraftPost[];
  emittedStaticBlocks: EmittedStaticBlock[];
  appliedStaticBlocks?: AppliedStaticBlock[];
  durationMs: number;
  error?: string;
}

const DEFAULT_TIMEOUT_MS = 3000;
const MAX_TIMEOUT_MS = 10000;
const DEFAULT_MEMORY_LIMIT_BYTES = 32 * 1024 * 1024;
const MAX_STACK_SIZE_BYTES = 512 * 1024;
const MAX_LOG_LINES = 100;
const MAX_LOG_LINE_LEN = 512;
const MAX_EMITTED_ITEMS = 25;

function toVmValue(vm: QuickJSContext, value: unknown): QuickJSHandle {
  const json = JSON.stringify(value === undefined ? null : value);
  const strHandle = vm.newString(json);
  try {
    const parseRes = vm.evalCode(`JSON.parse(${JSON.stringify(json)})`);
    if (parseRes.error) {
      parseRes.error.dispose();
      return vm.undefined;
    }
    return parseRes.value;
  } finally {
    strHandle.dispose();
  }
}

function cleanTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((t) => String(t || '').trim().replace(/^#+/, '').slice(0, 48))
    .filter(Boolean)
    .slice(0, 12);
}

/**
 * Executes a user- or LLM-authored JavaScript tool inside a QuickJS WebAssembly isolate.
 *
 * Security invariants:
 * - Zero Node.js APIs (`fs`, `child_process`, `process`, `require`, `fetch`, `Buffer` do not exist).
 * - Hard memory limit (32 MB), stack limit (512 KB), and CPU interrupt timeout (default 3s).
 * - Only explicitly declared `capabilities` are bound on the `studio` global object.
 * - Emitted outputs are strictly validated and returned as structured data (no direct DB/FS writes).
 */
export async function executeSandboxedTool(
  db: StudioDatabase,
  options: ToolExecutionOptions
): Promise<ToolExecutionResult> {
  const startedAt = Date.now();
  const timeoutMs = Math.max(100, Math.min(MAX_TIMEOUT_MS, options.timeoutMs ?? DEFAULT_TIMEOUT_MS));
  const memoryLimitBytes = Math.max(
    2 * 1024 * 1024,
    Math.min(64 * 1024 * 1024, options.memoryLimitBytes ?? DEFAULT_MEMORY_LIMIT_BYTES)
  );
  const capSet = new Set<ToolCapability>(options.capabilities.filter(isValidToolCapability));

  // H2 security boundary: peer feed content may never be emitted to public static site blocks/pages
  if (capSet.has('read:friends-feed') && capSet.has('emit:static-block')) {
    return {
      ok: false,
      logs: [],
      emittedNotes: [],
      emittedDrafts: [],
      emittedStaticBlocks: [],
      durationMs: 0,
      error:
        'Tools cannot combine read:friends-feed with emit:static-block. Peer feed data may only emit private memory notes or drafts.',
    };
  }

  const logs: string[] = [];
  const emittedNotes: EmittedMemoryNote[] = [];
  const emittedDrafts: EmittedDraftPost[] = [];
  const emittedStaticBlocks: EmittedStaticBlock[] = [];

  const QuickJS = await getQuickJS();
  const runtime = QuickJS.newRuntime();
  runtime.setMemoryLimit(memoryLimitBytes);
  runtime.setMaxStackSize(MAX_STACK_SIZE_BYTES);
  const deadline = Date.now() + timeoutMs;
  runtime.setInterruptHandler(() => Date.now() > deadline);

  const vm = runtime.newContext();
  try {
    // 1. Safe bounded console.log / console.warn
    const consoleObj = vm.newObject();
    const pushLog = (prefix: string) =>
      vm.newFunction(prefix || 'log', (...args) => {
        if (logs.length >= MAX_LOG_LINES) return;
        const line = args
          .map((a) => {
            const dumped = vm.dump(a);
            return typeof dumped === 'string' ? dumped : JSON.stringify(dumped);
          })
          .join(' ')
          .slice(0, MAX_LOG_LINE_LEN);
        logs.push(prefix ? `[${prefix}] ${line}` : line);
      });
    const logFn = pushLog('');
    const warnFn = pushLog('warn');
    vm.setProp(consoleObj, 'log', logFn);
    vm.setProp(consoleObj, 'warn', warnFn);
    vm.setProp(vm.global, 'console', consoleObj);
    logFn.dispose();
    warnFn.dispose();
    consoleObj.dispose();

    // 2. Scoped `studio` capability bridge
    const studioObj = vm.newObject();

    const inputHandle = toVmValue(vm, options.input ?? {});
    vm.setProp(studioObj, 'input', inputHandle);
    vm.setProp(vm.global, 'input', inputHandle);
    inputHandle.dispose();

    if (capSet.has('read:profile')) {
      const fn = vm.newFunction('getProfile', () => {
        const p = db.getProfile();
        return toVmValue(vm, {
          displayName: p.displayName,
          handle: p.handle,
          siteUrl: p.siteUrl,
          did: p.did,
          tagline: p.tagline,
          bio: p.bio,
          location: p.location,
          interests: p.interests || [],
        });
      });
      vm.setProp(studioObj, 'getProfile', fn);
      fn.dispose();
    }

    if (capSet.has('read:own-items')) {
      const fn = vm.newFunction('getOwnItems', (filterHandle) => {
        const filter = (filterHandle ? vm.dump(filterHandle) : {}) as {
          tag?: string;
          type?: string;
          limit?: number;
        };
        let list = db.getItems().filter((i) => i.audience !== 'friends');
        if (filter?.type) list = list.filter((i) => i.type === String(filter.type));
        if (filter?.tag) {
          const want = String(filter.tag).toLowerCase().replace(/^#+/, '');
          list = list.filter((i) => (i.tags || []).some((t) => t.toLowerCase() === want));
        }
        const limit = Math.max(1, Math.min(200, Number(filter?.limit) || 100));
        return toVmValue(
          vm,
          list.slice(0, limit).map((i) => ({
            id: i.id,
            type: i.type,
            title: i.title,
            commentary: i.commentary,
            tags: i.tags || [],
            rating: i.rating,
            targetUrl: i.targetUrl,
            canonicalUrl: i.canonicalUrl,
            createdAt: i.createdAt,
          }))
        );
      });
      vm.setProp(studioObj, 'getOwnItems', fn);
      fn.dispose();
    }

    if (capSet.has('read:friends-feed')) {
      const fn = vm.newFunction('getFriendsFeed', (filterHandle) => {
        const filter = (filterHandle ? vm.dump(filterHandle) : {}) as {
          days?: number;
          tag?: string;
          limit?: number;
        };
        let list = db
          .getCuratedNetworkFeed()
          .entries.filter((e) => e.verifiedSignature === true && e.audience !== 'friends');
        if (filter?.days && Number(filter.days) > 0) {
          const cutoff = Date.now() - Number(filter.days) * 86_400_000;
          list = list.filter((e) => Date.parse(e.createdAt) >= cutoff);
        }
        if (filter?.tag) {
          const want = String(filter.tag).toLowerCase().replace(/^#+/, '');
          list = list.filter((e) => (e.tags || []).some((t) => t.toLowerCase() === want));
        }
        const limit = Math.max(1, Math.min(200, Number(filter?.limit) || 100));
        return toVmValue(
          vm,
          list.slice(0, limit).map((e) => ({
            friendName: e.friendName,
            friendSiteUrl: e.friendSiteUrl,
            entryType: e.entryType,
            title: e.title,
            commentary: e.commentary,
            tags: e.tags || [],
            canonicalUrl: e.canonicalUrl,
            targetUrl: e.targetUrl,
            createdAt: e.createdAt,
          }))
        );
      });
      vm.setProp(studioObj, 'getFriendsFeed', fn);
      fn.dispose();
    }

    if (capSet.has('write:memory-note')) {
      const fn = vm.newFunction('emitMemoryNote', (argHandle) => {
        if (emittedNotes.length >= MAX_EMITTED_ITEMS) return vm.false;
        const raw = (argHandle ? vm.dump(argHandle) : {}) as Record<string, unknown>;
        const title = String(raw?.title || '').trim().slice(0, 160);
        const body = String(raw?.body || '').trim().slice(0, 20_000);
        if (!title && !body) return vm.false;
        emittedNotes.push({
          title: title || 'Scripted Note',
          body,
          tags: cleanTags(raw?.tags),
        });
        return vm.true;
      });
      vm.setProp(studioObj, 'emitMemoryNote', fn);
      fn.dispose();
    }

    if (capSet.has('write:draft-post')) {
      const fn = vm.newFunction('emitDraftPost', (argHandle) => {
        if (emittedDrafts.length >= MAX_EMITTED_ITEMS) return vm.false;
        const raw = (argHandle ? vm.dump(argHandle) : {}) as Record<string, unknown>;
        const title = String(raw?.title || '').trim().slice(0, 160);
        const commentary = String(raw?.commentary || '').trim().slice(0, 20_000);
        if (!commentary) return vm.false;
        emittedDrafts.push({
          title: title || commentary.split('\n')[0].slice(0, 80),
          commentary,
          tags: cleanTags(raw?.tags),
        });
        return vm.true;
      });
      vm.setProp(studioObj, 'emitDraftPost', fn);
      fn.dispose();
    }

    if (capSet.has('emit:static-block')) {
      const fn = vm.newFunction('emitStaticBlock', (argHandle) => {
        if (emittedStaticBlocks.length >= MAX_EMITTED_ITEMS) return vm.false;
        const raw = (argHandle ? vm.dump(argHandle) : {}) as Record<string, unknown>;
        const id = String(raw?.id || '')
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9_-]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 64);
        const title = String(raw?.title || '').trim().slice(0, 120);
        const markdown = String(raw?.markdown || '').trim().slice(0, 10_000);
        const placement: 'profile' | 'page' = raw?.placement === 'page' ? 'page' : 'profile';
        if (!id || !markdown) return vm.false;
        emittedStaticBlocks.push({ id, title: title || id, markdown, placement });
        return vm.true;
      });
      vm.setProp(studioObj, 'emitStaticBlock', fn);
      fn.dispose();
    }

    vm.setProp(vm.global, 'studio', studioObj);
    studioObj.dispose();

    // Wrap user code in an IIFE so `return ...` works naturally and top-level bindings stay isolated
    const wrapped = `(function() {\n"use strict";\n${options.code}\n})();`;
    const result = vm.evalCode(wrapped, 'user-tool.js');
    if (result.error) {
      const errVal = vm.dump(result.error);
      result.error.dispose();
      const errObj = errVal && typeof errVal === 'object' ? (errVal as Record<string, unknown>) : null;
      let errMsg =
        errObj && 'message' in errObj ? String(errObj.message) : String(errVal);
      if (errObj && typeof errObj.stack === 'string') {
        const lineMatch = /user-tool\.js:(\d+)/.exec(errObj.stack);
        if (lineMatch) {
          const userLine = Math.max(1, Number(lineMatch[1]) - 2);
          if (!errMsg.includes('line ')) {
            errMsg = `${errMsg} (line ${userLine})`;
          }
        }
      }
      return {
        ok: false,
        logs,
        emittedNotes,
        emittedDrafts,
        emittedStaticBlocks,
        durationMs: Date.now() - startedAt,
        error: Date.now() > deadline ? `Tool execution timed out after ${timeoutMs}ms.` : errMsg,
      };
    }

    const value = vm.dump(result.value);
    result.value.dispose();

    // Optionally persist emitted private memory notes when explicitly requested
    if (options.applyMemoryNotes && emittedNotes.length > 0) {
      for (const note of emittedNotes) {
        db.createMemoryNote({
          title: note.title,
          content: note.body,
          tags: [...new Set(['toolsmith', ...note.tags])],
          authorKind: 'agent',
        });
      }
    }

    // Optionally apply emitted static blocks to profile layout widgets or standalone static subpages
    const appliedStaticBlocks: AppliedStaticBlock[] = [];
    if (options.applyStaticBlocks && emittedStaticBlocks.length > 0) {
      for (const block of emittedStaticBlocks) {
        if (block.placement === 'page') {
          const saved = db.upsertToolPage({
            slug: block.id,
            title: block.title,
            markdown: block.markdown,
            toolId: options.toolId,
          });
          appliedStaticBlocks.push({
            id: saved.slug,
            placement: 'page',
            target: `pages/${saved.slug}/index.html`,
          });
        } else {
          const blockId = db.upsertToolLayoutBlock({
            id: block.id,
            title: block.title,
            markdown: block.markdown,
          });
          appliedStaticBlocks.push({
            id: block.id,
            placement: 'profile',
            target: `layout:${blockId}`,
          });
        }
      }
    }

    return {
      ok: true,
      value,
      logs,
      emittedNotes,
      emittedDrafts,
      emittedStaticBlocks,
      ...(appliedStaticBlocks.length > 0 ? { appliedStaticBlocks } : {}),
      durationMs: Date.now() - startedAt,
    };
  } finally {
    vm.dispose();
    runtime.dispose();
  }
}
