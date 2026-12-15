import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Code2,
  FileText,
  Play,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  AlertTriangle,
} from 'lucide-react';

export type ToolCapabilityView =
  | 'read:profile'
  | 'read:own-items'
  | 'read:friends-feed'
  | 'write:memory-note'
  | 'write:draft-post'
  | 'emit:static-block';

export interface UserToolView {
  id: string;
  name: string;
  description: string;
  code: string;
  capabilities: ToolCapabilityView[];
  createdAt: string;
  updatedAt: string;
  lastRunAt?: string;
}

export interface ToolPageView {
  slug: string;
  title: string;
  markdown: string;
  toolId?: string;
  updatedAt: string;
}

export interface ToolExecutionResultView {
  ok: boolean;
  value?: unknown;
  logs: string[];
  emittedNotes: Array<{ title: string; body: string; tags: string[] }>;
  emittedDrafts: Array<{ title: string; commentary: string; tags: string[] }>;
  emittedStaticBlocks: Array<{
    id: string;
    title: string;
    markdown: string;
    placement: 'profile' | 'page';
  }>;
  appliedStaticBlocks?: Array<{
    id: string;
    placement: 'profile' | 'page';
    target: string;
  }>;
  durationMs: number;
  error?: string;
}

interface CapabilityMeta {
  id: ToolCapabilityView;
  label: string;
  hint: string;
}

const CAPABILITY_LIST: CapabilityMeta[] = [
  { id: 'read:profile', label: 'read:profile', hint: 'Read public profile name, bio, interests (never keys)' },
  { id: 'read:own-items', label: 'read:own-items', hint: 'Read your public posts/reviews (excludes friends-only)' },
  { id: 'read:friends-feed', label: 'read:friends-feed', hint: 'Read verified posts from your friends feed' },
  { id: 'write:memory-note', label: 'write:memory-note', hint: 'Emit private memory notes (saved when Applied)' },
  { id: 'write:draft-post', label: 'write:draft-post', hint: 'Emit draft post suggestions for review' },
  { id: 'emit:static-block', label: 'emit:static-block', hint: 'Emit safe Markdown profile widgets or /pages/<slug>/ subpages' },
];

interface StarterTemplate {
  id: string;
  name: string;
  description: string;
  capabilities: ToolCapabilityView[];
  inputJson: string;
  code: string;
}

const STARTER_TEMPLATES: StarterTemplate[] = [
  {
    id: 'tag-index',
    name: 'Topic Index Widget',
    description: 'Counts your public #tags and builds a clean Markdown index widget for your profile.',
    capabilities: ['read:own-items', 'emit:static-block'],
    inputJson: '{\n  "maxTags": 12\n}',
    code: `const items = studio.getOwnItems({ limit: 200 });
const counts = {};
for (const item of items) {
  for (const tag of item.tags || []) {
    const key = String(tag).toLowerCase();
    counts[key] = (counts[key] || 0) + 1;
  }
}
const sorted = Object.entries(counts)
  .sort((a, b) => b[1] - a[1])
  .slice(0, Number(input.maxTags) || 12);

const lines = sorted.length
  ? sorted.map(([tag, n]) => '- **#' + tag + '** — ' + n + (n === 1 ? ' post' : ' posts'))
  : ['*No tagged posts yet.*'];

studio.emitStaticBlock({
  id: 'topic-index',
  title: 'Topics on This Site',
  placement: 'profile',
  markdown: lines.join('\\n'),
});

console.log('Indexed ' + sorted.length + ' tags across ' + items.length + ' posts.');
return { totalPosts: items.length, topTags: sorted };`,
  },
  {
    id: 'bookshelf-page',
    name: 'Bookshelf & Reviews Page',
    description: 'Generates a standalone static /pages/bookshelf/index.html table from your reviews or tagged posts.',
    capabilities: ['read:own-items', 'emit:static-block'],
    inputJson: '{\n  "tag": ""\n}',
    code: `const items = studio.getOwnItems(input.tag ? { tag: input.tag, limit: 200 } : { limit: 200 });
const rows = items.map((item) => {
  const stars = item.rating ? '★'.repeat(item.rating) : '—';
  const tags = (item.tags || []).map((t) => '#' + t).join(' ');
  return '| ' + item.title.replace(/\\|/g, '/') + ' | ' + stars + ' | ' + tags + ' |';
});

const md = [
  'A static index generated locally from my Webring Studio library.',
  '',
  '| Title | Rating | Tags |',
  '| --- | --- | --- |',
  ...(rows.length ? rows : ['| *(No matching items yet)* | — | — |']),
].join('\\n');

studio.emitStaticBlock({
  id: 'bookshelf',
  title: 'Library & Shelf',
  placement: 'page',
  markdown: md,
});

return { count: items.length, page: '/pages/bookshelf/index.html' };`,
  },
  {
    id: 'friend-digest',
    name: '7-Day Friend Digest',
    description: 'Summarizes recent posts from your friends feed into a private Memory Note.',
    capabilities: ['read:friends-feed', 'write:memory-note'],
    inputJson: '{\n  "days": 7\n}',
    code: `const days = Number(input.days) || 7;
const entries = studio.getFriendsFeed({ days, limit: 50 });
const bullets = entries.map((e) => '- **' + e.friendName + '**: ' + (e.title || e.commentary.slice(0, 80)));

studio.emitMemoryNote({
  title: 'Friend Digest (Last ' + days + ' Days)',
  body: bullets.length ? bullets.join('\\n') : 'No new friend posts in the last ' + days + ' days.',
  tags: ['digest', 'friends'],
});

console.log('Scanned ' + entries.length + ' recent friend posts.');
return { days, entriesCount: entries.length };`,
  },
];

interface ToolsmithPanelProps {
  activePersonaId: string;
  onListTools: () => Promise<UserToolView[]>;
  onSaveTool: (input: {
    id?: string;
    name: string;
    description: string;
    code: string;
    capabilities: ToolCapabilityView[];
  }) => Promise<UserToolView>;
  onDeleteTool: (toolId: string) => Promise<boolean>;
  onRunTool: (opts: {
    toolId?: string;
    code?: string;
    capabilities?: ToolCapabilityView[];
    input?: Record<string, unknown>;
    applyMemoryNotes?: boolean;
    applyStaticBlocks?: boolean;
  }) => Promise<ToolExecutionResultView>;
  onListToolPages: () => Promise<ToolPageView[]>;
  onDeleteToolPage: (slug: string) => Promise<boolean>;
  onGenerateWithLocalLlm?: (prompt: string) => Promise<{
    name: string;
    description: string;
    capabilities: ToolCapabilityView[];
    code: string;
    inputJson: string;
  }>;
  onApplied?: () => Promise<void> | void;
}

export const ToolsmithPanel: React.FC<ToolsmithPanelProps> = ({
  activePersonaId,
  onListTools,
  onSaveTool,
  onDeleteTool,
  onRunTool,
  onListToolPages,
  onDeleteToolPage,
  onGenerateWithLocalLlm,
  onApplied,
}) => {
  const [tools, setTools] = useState<UserToolView[]>([]);
  const [pages, setPages] = useState<ToolPageView[]>([]);
  const [loading, setLoading] = useState(false);

  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const [name, setName] = useState(STARTER_TEMPLATES[0].name);
  const [description, setDescription] = useState(STARTER_TEMPLATES[0].description);
  const [capabilities, setCapabilities] = useState<ToolCapabilityView[]>(STARTER_TEMPLATES[0].capabilities);
  const [code, setCode] = useState(STARTER_TEMPLATES[0].code);
  const [inputJson, setInputJson] = useState(STARTER_TEMPLATES[0].inputJson);

  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [generating, setGenerating] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<ToolExecutionResultView | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [toolList, pageList] = await Promise.all([onListTools(), onListToolPages()]);
      setTools(toolList);
      setPages(pageList);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [onListTools, onListToolPages]);

  useEffect(() => {
    void refresh();
  }, [activePersonaId, refresh]);

  const selectTool = (tool: UserToolView) => {
    setSelectedId(tool.id);
    setName(tool.name);
    setDescription(tool.description);
    setCapabilities(tool.capabilities);
    setCode(tool.code);
    setInputJson('{}');
    setLastResult(null);
    setStatusMsg(null);
    setErrorMsg(null);
  };

  const loadTemplate = (tpl: StarterTemplate) => {
    setSelectedId(undefined);
    setName(tpl.name);
    setDescription(tpl.description);
    setCapabilities([...tpl.capabilities]);
    setCode(tpl.code);
    setInputJson(tpl.inputJson);
    setLastResult(null);
    setStatusMsg(`Loaded starter template "${tpl.name}". Dry-run or Save to keep it.`);
    setErrorMsg(null);
  };

  const handleNewBlank = () => {
    setSelectedId(undefined);
    setName('My Custom Tool');
    setDescription('');
    setCapabilities(['read:own-items']);
    setCode(`const items = studio.getOwnItems({ limit: 20 });\nreturn { count: items.length };`);
    setInputJson('{}');
    setLastResult(null);
    setStatusMsg(null);
    setErrorMsg(null);
  };

  const toggleCapability = (cap: ToolCapabilityView) => {
    setCapabilities((prev) =>
      prev.includes(cap) ? prev.filter((c) => c !== cap) : [...prev, cap]
    );
  };

  const parseInputJson = (): Record<string, unknown> => {
    const trimmed = inputJson.trim();
    if (!trimmed) return {};
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Input JSON must be an object (e.g. {"tag": "books"}).');
    }
    return parsed as Record<string, unknown>;
  };

  const handleGenerate = async (promptOverride?: string) => {
    const promptText = (promptOverride ?? aiPrompt).trim();
    if (!onGenerateWithLocalLlm || !promptText) return;
    setGenerating(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const draft = await onGenerateWithLocalLlm(promptText);
      setSelectedId(undefined);
      setName(draft.name);
      setDescription(draft.description);
      setCapabilities(draft.capabilities);
      setCode(draft.code);
      setInputJson(draft.inputJson || '{}');
      setLastResult(null);
      setStatusMsg(`Generated draft "${draft.name}" via Local LLM. Review code & capabilities, then Dry-Run before saving.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setGenerating(false);
    }
  };

  const handleFixWithLocalLlm = async () => {
    if (!onGenerateWithLocalLlm || !lastResult?.error) return;
    const repairPrompt = [
      `Fix this QuickJS-WASM Toolsmith script error: ${lastResult.error}`,
      `Tool name: ${name}`,
      `Description: ${description}`,
      'Broken code:',
      '```js',
      code,
      '```',
      'Return the corrected complete script (no syntax errors, no empty ${} interpolations, valid ES2020 JavaScript).',
    ].join('\n');
    await handleGenerate(repairPrompt);
  };

  const handleSave = async () => {
    setSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const saved = await onSaveTool({
        id: selectedId,
        name: name.trim(),
        description: description.trim(),
        code,
        capabilities,
      });
      setSelectedId(saved.id);
      setStatusMsg(`Saved tool "${saved.name}" (${saved.id}).`);
      await refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (toolId: string) => {
    setErrorMsg(null);
    try {
      await onDeleteTool(toolId);
      if (selectedId === toolId) {
        setSelectedId(undefined);
      }
      setStatusMsg('Deleted saved tool.');
      await refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRun = async (apply: boolean) => {
    setRunning(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const parsedInput = parseInputJson();
      const res = await onRunTool({
        code,
        capabilities,
        input: parsedInput,
        applyMemoryNotes: apply && capabilities.includes('write:memory-note'),
        applyStaticBlocks: apply && capabilities.includes('emit:static-block'),
      });
      setLastResult(res);
      if (res.ok && apply) {
        const appliedCount = (res.appliedStaticBlocks?.length || 0) + (capabilities.includes('write:memory-note') ? res.emittedNotes.length : 0);
        setStatusMsg(
          appliedCount > 0
            ? `Applied ${appliedCount} output(s). Publish or Preview to see static widgets/pages.`
            : 'Tool ran cleanly (no outputs to apply).'
        );
        await refresh();
        if (onApplied) await onApplied();
      } else if (res.ok) {
        setStatusMsg(`Dry-run completed in ${res.durationMs}ms (no changes written).`);
      } else {
        setErrorMsg(res.error || 'Tool execution failed.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const handleDeletePage = async (slug: string) => {
    setErrorMsg(null);
    try {
      await onDeleteToolPage(slug);
      setStatusMsg(`Removed static subpage /pages/${slug}/index.html (effective on next publish).`);
      await refresh();
      if (onApplied) await onApplied();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-12">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold flex items-center gap-2.5 text-white">
            <Terminal className="w-6 h-6 text-indigo-400" />
            Toolsmith — Sandboxed Code Executor
          </h2>
          <p className="text-sm text-slate-400 mt-1 max-w-3xl">
            Script personal tools on the fly inside a WebAssembly QuickJS isolate to build custom static profile widgets,
            standalone <code className="text-indigo-300">/pages/&lt;slug&gt;/</code> subpages, or private friend digests.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 border border-slate-700 transition"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Security Boundary Callout */}
      <div className="rounded-xl bg-emerald-950/30 border border-emerald-500/30 p-3.5 flex items-start gap-3 text-xs text-emerald-200">
        <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
        <div>
          <strong className="text-emerald-100">Strict WASM Sandbox:</strong> Scripts run inside an isolated QuickJS WebAssembly runtime
          (32 MB RAM cap, 3s CPU timeout, zero filesystem, network, or private-key access). Emitted Markdown is sanitized with strict CSP
          (<code className="text-emerald-300">default-src &apos;none&apos;</code>) before export, and <code className="text-emerald-300">user_tools</code> stay strictly local.
        </div>
      </div>

      {(statusMsg || errorMsg) && (
        <div
          className={`rounded-xl p-3 text-xs flex items-center gap-2 border ${
            errorMsg
              ? 'bg-rose-950/40 border-rose-500/40 text-rose-200'
              : 'bg-indigo-950/40 border-indigo-500/40 text-indigo-200'
          }`}
        >
          {errorMsg ? (
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-indigo-400 shrink-0" />
          )}
          <span>{errorMsg || statusMsg}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Sidebar: Saved Tools + Templates + Generated Pages */}
        <div className="lg:col-span-4 space-y-5">
          {/* Saved Tools */}
          <div className="rounded-xl bg-slate-900 border border-slate-800 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">Saved Tools ({tools.length})</h3>
              <button
                type="button"
                onClick={handleNewBlank}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white transition"
              >
                <Plus className="w-3.5 h-3.5" /> New
              </button>
            </div>
            {tools.length === 0 ? (
              <p className="text-xs text-slate-400">
                No saved tools yet. Pick a starter template below or ask your AI assistant via MCP (<code className="text-slate-300">webring_save_user_tool</code>).
              </p>
            ) : (
              <div className="space-y-2">
                {tools.map((t) => (
                  <div
                    key={t.id}
                    className={`rounded-lg border p-2.5 transition ${
                      selectedId === t.id
                        ? 'bg-indigo-950/40 border-indigo-500/60'
                        : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => selectTool(t)}
                        className="text-left min-w-0 flex-1"
                      >
                        <div className="text-xs font-semibold text-white truncate">{t.name}</div>
                        {t.description && (
                          <div className="text-[11px] text-slate-400 line-clamp-2 mt-0.5">{t.description}</div>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(t.id)}
                        title="Delete tool"
                        aria-label={`Delete ${t.name}`}
                        className="p-1 rounded text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1 mt-2">
                      {t.capabilities.map((cap) => (
                        <span
                          key={cap}
                          className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 font-mono"
                        >
                          {cap}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Starter Templates */}
          <div className="rounded-xl bg-slate-900 border border-slate-800 p-4 space-y-2.5">
            <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-amber-400" />
              Starter Templates
            </h3>
            <div className="space-y-2">
              {STARTER_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => loadTemplate(tpl)}
                  className="w-full text-left p-2.5 rounded-lg bg-slate-950/60 hover:bg-slate-800/80 border border-slate-800 hover:border-indigo-500/40 transition"
                >
                  <div className="text-xs font-semibold text-indigo-300">{tpl.name}</div>
                  <div className="text-[11px] text-slate-400 mt-0.5">{tpl.description}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Generated Static Subpages */}
          <div className="rounded-xl bg-slate-900 border border-slate-800 p-4 space-y-2.5">
            <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
              <FileText className="w-4 h-4 text-cyan-400" />
              Static Subpages ({pages.length})
            </h3>
            {pages.length === 0 ? (
              <p className="text-xs text-slate-400">
                Tools emitting <code className="text-slate-300">placement: &apos;page&apos;</code> will publish script-free pages under <code className="text-slate-300">/pages/&lt;slug&gt;/</code>.
              </p>
            ) : (
              <div className="space-y-2">
                {pages.map((p) => (
                  <div
                    key={p.slug}
                    className="flex items-center justify-between gap-2 p-2 rounded-lg bg-slate-950/60 border border-slate-800"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white truncate">{p.title}</div>
                      <div className="text-[11px] font-mono text-cyan-300 truncate">/pages/{p.slug}/index.html</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeletePage(p.slug)}
                      title="Delete generated subpage"
                      aria-label={`Delete subpage ${p.slug}`}
                      className="p-1 rounded text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right Workspace: Editor, Capabilities, Runner & Output */}
        <div className="lg:col-span-8 space-y-4">
          {onGenerateWithLocalLlm && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleGenerate();
              }}
              className="rounded-xl bg-slate-900 border border-indigo-500/30 p-3.5 flex flex-wrap sm:flex-nowrap items-center gap-2.5"
            >
              <Sparkles className="w-4 h-4 text-cyan-400 shrink-0" />
              <input
                type="text"
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                disabled={generating}
                placeholder="Ask your Local LLM to draft a tool (e.g. “Build a /pages/recipes/ index from my #recipe posts”)…"
                className="flex-1 min-w-0 px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
              />
              <button
                type="submit"
                disabled={generating || !aiPrompt.trim()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 text-xs font-semibold text-white shrink-0 transition"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {generating ? 'Drafting…' : 'Draft with Local LLM'}
              </button>
            </form>
          )}
          <div className="rounded-xl bg-slate-900 border border-slate-800 p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Tool Name</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Bookshelf Generator"
                  className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Description</label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="What does this tool compute?"
                  className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>

            {/* Capabilities */}
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-2">
                Declared Capabilities (Least Privilege)
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {CAPABILITY_LIST.map((cap) => {
                  const checked = capabilities.includes(cap.id);
                  return (
                    <label
                      key={cap.id}
                      className={`flex items-start gap-2 p-2 rounded-lg border cursor-pointer transition ${
                        checked
                          ? 'bg-indigo-950/30 border-indigo-500/50 text-white'
                          : 'bg-slate-950/50 border-slate-800 text-slate-400 hover:border-slate-700'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleCapability(cap.id)}
                        className="mt-0.5 rounded border-slate-600 bg-slate-900 text-indigo-500"
                      />
                      <span className="min-w-0">
                        <span className="block text-xs font-mono font-semibold text-slate-200">{cap.label}</span>
                        <span className="block text-[11px] text-slate-400">{cap.hint}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Code Editor */}
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1 flex items-center gap-1.5">
                <Code2 className="w-3.5 h-3.5 text-indigo-400" />
                JavaScript Body (runs in QuickJS-WASM with <code className="text-indigo-300">studio</code> &amp; <code className="text-indigo-300">input</code>)
              </label>
              <textarea
                value={code}
                onChange={(e) => setCode(e.target.value)}
                rows={12}
                spellCheck={false}
                className="w-full px-3 py-2.5 rounded-lg bg-slate-950 border border-slate-700 font-mono text-xs text-slate-100 leading-relaxed focus:outline-none focus:border-indigo-500"
              />
            </div>

            {/* Optional Input JSON */}
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Optional Input JSON (<code className="text-slate-400">input</code>)
              </label>
              <textarea
                value={inputJson}
                onChange={(e) => setInputJson(e.target.value)}
                rows={3}
                spellCheck={false}
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 font-mono text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
              />
            </div>

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={saving || !name.trim() || !code.trim()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-xs font-semibold text-white border border-slate-700 transition"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? 'Saving…' : selectedId ? 'Update Tool' : 'Save Tool'}
              </button>
              <button
                type="button"
                onClick={() => void handleRun(false)}
                disabled={running || !code.trim()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-xs font-semibold text-white transition"
              >
                <Play className="w-3.5 h-3.5" />
                {running ? 'Running…' : 'Dry-Run Preview'}
              </button>
              <button
                type="button"
                onClick={() => void handleRun(true)}
                disabled={
                  running ||
                  !code.trim() ||
                  (!capabilities.includes('emit:static-block') && !capabilities.includes('write:memory-note'))
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-xs font-semibold text-white transition"
                title="Run and persist emitted static widgets/pages or memory notes"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Run &amp; Apply Outputs
              </button>
            </div>
          </div>

          {/* Execution Result Preview */}
          {lastResult && (
            <div className="rounded-xl bg-slate-900 border border-slate-800 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  Execution Output
                  <span
                    className={`text-[11px] px-2 py-0.5 rounded-full font-semibold ${
                      lastResult.ok
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-rose-500/20 text-rose-300'
                    }`}
                  >
                    {lastResult.ok ? 'OK' : 'Error'} · {lastResult.durationMs}ms
                  </span>
                </h3>
              </div>

              {lastResult.error && (
                <div className="space-y-2">
                  <pre className="p-3 rounded-lg bg-rose-950/40 border border-rose-500/30 text-xs text-rose-200 font-mono whitespace-pre-wrap">
                    {lastResult.error}
                  </pre>
                  {onGenerateWithLocalLlm && (
                    <button
                      type="button"
                      onClick={() => void handleFixWithLocalLlm()}
                      disabled={generating}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 text-xs font-semibold text-white transition"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      {generating ? 'Fixing with Local LLM…' : 'Fix Error with Local LLM'}
                    </button>
                  )}
                </div>
              )}

              {lastResult.logs.length > 0 && (
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                    Console Logs
                  </div>
                  <pre className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-300 font-mono whitespace-pre-wrap">
                    {lastResult.logs.join('\n')}
                  </pre>
                </div>
              )}

              {lastResult.value !== undefined && (
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                    Return Value
                  </div>
                  <pre className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-indigo-200 font-mono overflow-x-auto">
                    {JSON.stringify(lastResult.value, null, 2)}
                  </pre>
                </div>
              )}

              {lastResult.emittedStaticBlocks.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-cyan-400">
                    Emitted Static Blocks ({lastResult.emittedStaticBlocks.length})
                  </div>
                  {lastResult.emittedStaticBlocks.map((b) => (
                    <div key={`${b.placement}-${b.id}`} className="rounded-lg bg-slate-950 border border-slate-800 p-3">
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <span className="text-xs font-semibold text-white">{b.title}</span>
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-300">
                          {b.placement === 'page' ? `/pages/${b.id}/index.html` : `profile widget: ${b.id}`}
                        </span>
                      </div>
                      <pre className="text-xs text-slate-300 font-mono whitespace-pre-wrap">{b.markdown}</pre>
                    </div>
                  ))}
                </div>
              )}

              {lastResult.emittedNotes.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-amber-400">
                    Emitted Memory Notes ({lastResult.emittedNotes.length})
                  </div>
                  {lastResult.emittedNotes.map((n, idx) => (
                    <div key={idx} className="rounded-lg bg-slate-950 border border-slate-800 p-3">
                      <div className="text-xs font-semibold text-white">{n.title}</div>
                      <pre className="text-xs text-slate-300 font-mono whitespace-pre-wrap mt-1">{n.body}</pre>
                    </div>
                  ))}
                </div>
              )}

              {lastResult.emittedDrafts.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-purple-400">
                    Emitted Draft Posts ({lastResult.emittedDrafts.length})
                  </div>
                  {lastResult.emittedDrafts.map((d, idx) => (
                    <div key={idx} className="rounded-lg bg-slate-950 border border-slate-800 p-3">
                      <div className="text-xs font-semibold text-white">{d.title}</div>
                      <pre className="text-xs text-slate-300 font-mono whitespace-pre-wrap mt-1">{d.commentary}</pre>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
