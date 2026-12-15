import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Cpu,
  RefreshCw,
  Save,
  Send,
  ShieldCheck,
  Sparkles,
  Wrench,
} from 'lucide-react';

export type LocalLlmProviderView = 'ollama' | 'lmstudio' | 'custom';

export interface LocalLlmConfigView {
  provider: LocalLlmProviderView;
  baseUrl: string;
  model: string;
  allowNonLoopback: boolean;
  maxToolSteps: number;
  temperature: number;
  hasApiKey: boolean;
}

export interface LocalLlmProbeResultView {
  provider: LocalLlmProviderView;
  baseUrl: string;
  reachable: boolean;
  models: string[];
  error?: string;
}

export interface LocalLlmToolTraceView {
  name: string;
  args: Record<string, unknown>;
  ok: boolean;
  pendingApproval: boolean;
  summary: string;
}

export interface LocalLlmTurnResultView {
  ok: boolean;
  reply: string;
  toolTraces: LocalLlmToolTraceView[];
  pendingApprovalsTriggered: number;
  error?: string;
}

interface ChatEntry {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  toolTraces?: LocalLlmToolTraceView[];
  pendingApprovalsTriggered?: number;
}

interface LocalLlmPanelProps {
  activePersonaName: string;
  onGetConfig: () => Promise<LocalLlmConfigView>;
  onSaveConfig: (patch: Record<string, unknown>) => Promise<LocalLlmConfigView>;
  onProbe: () => Promise<LocalLlmProbeResultView[]>;
  onListModels: (opts?: { baseUrl?: string; allowNonLoopback?: boolean }) => Promise<string[]>;
  onChat: (opts: {
    userMessage: string;
    history: Array<{ role: 'user' | 'assistant'; content: string }>;
  }) => Promise<LocalLlmTurnResultView>;
  onAfterTurn?: () => Promise<void> | void;
}

const PROVIDER_URLS: Record<LocalLlmProviderView, string> = {
  ollama: 'http://127.0.0.1:11434/v1',
  lmstudio: 'http://127.0.0.1:1234/v1',
  custom: 'http://127.0.0.1:8080/v1',
};

const QUICK_PROMPTS = [
  'Sync my friends and give me a quick summary of what they posted recently.',
  'Review my recent posts and draft a short status update for me to review.',
  'List my connected hubs and check my webring memberships.',
  'Search my memory notes for any unfinished tasks or open decisions.',
];

export const LocalLlmPanel: React.FC<LocalLlmPanelProps> = ({
  activePersonaName,
  onGetConfig,
  onSaveConfig,
  onProbe,
  onListModels,
  onChat,
  onAfterTurn,
}) => {
  const [provider, setProvider] = useState<LocalLlmProviderView>('ollama');
  const [baseUrl, setBaseUrl] = useState(PROVIDER_URLS.ollama);
  const [model, setModel] = useState('');
  const [allowNonLoopback, setAllowNonLoopback] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const [probing, setProbing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [messages, setMessages] = useState<ChatEntry[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);

  const loadConfig = useCallback(async () => {
    try {
      const cfg = await onGetConfig();
      setProvider(cfg.provider);
      setBaseUrl(cfg.baseUrl);
      setModel(cfg.model);
      setAllowNonLoopback(cfg.allowNonLoopback);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  }, [onGetConfig]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const handleProbe = async () => {
    setProbing(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const results = await onProbe();
      const found = results.find((r) => r.reachable && r.models.length > 0) || results.find((r) => r.reachable);
      if (found) {
        setProvider(found.provider);
        setBaseUrl(found.baseUrl);
        setModels(found.models);
        const chosenModel = model && found.models.includes(model) ? model : found.models[0] || '';
        setModel(chosenModel);
        await onSaveConfig({
          provider: found.provider,
          baseUrl: found.baseUrl,
          model: chosenModel,
          allowNonLoopback: false,
        });
        setStatusMsg(
          `Detected ${found.provider === 'ollama' ? 'Ollama' : 'LM Studio'} (${found.models.length} model${found.models.length === 1 ? '' : 's'}).`
        );
      } else {
        setStatusMsg('No local Ollama (11434) or LM Studio (1234) server responded on localhost.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setProbing(false);
    }
  };

  const handleFetchModels = async () => {
    setProbing(true);
    setErrorMsg(null);
    try {
      const list = await onListModels({ baseUrl, allowNonLoopback });
      setModels(list);
      if (!model && list.length > 0) setModel(list[0]);
      setStatusMsg(`Found ${list.length} model(s) at ${baseUrl}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setProbing(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const saved = await onSaveConfig({
        provider,
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        allowNonLoopback,
      });
      setBaseUrl(saved.baseUrl);
      setModel(saved.model);
      setStatusMsg(`Saved Local LLM settings (${saved.model || 'no model selected'}).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || sending) return;
    setSending(true);
    setErrorMsg(null);
    const userEntry: ChatEntry = { id: `u-${Date.now()}`, role: 'user', content: text };
    const nextHistory = messages.map((m) => ({ role: m.role, content: m.content }));
    setMessages((prev) => [...prev, userEntry]);
    if (!textOverride) setInput('');

    try {
      const res = await onChat({ userMessage: text, history: nextHistory });
      if (!res.ok) {
        setErrorMsg(res.error || 'Local LLM request failed.');
      } else {
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            content: res.reply || '(No response text)',
            toolTraces: res.toolTraces,
            pendingApprovalsTriggered: res.pendingApprovalsTriggered,
          },
        ]);
        if (res.toolTraces.length > 0 && onAfterTurn) {
          await onAfterTurn();
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="rounded-xl bg-slate-900 border border-slate-800 p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <Cpu className="w-5 h-5 text-cyan-400" />
            Built-In Local LLM Assistant (Ollama / LM Studio)
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Run a local tool-calling model (e.g. <code className="text-slate-300">qwen2.5:7b</code>, <code className="text-slate-300">llama3.1:8b</code>) to draft queued posts, sync friends, search hubs, and generate Toolsmith scripts for <strong className="text-slate-200">{activePersonaName}</strong>.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleProbe()}
          disabled={probing}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-xs font-semibold text-white transition"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${probing ? 'animate-spin' : ''}`} />
          {probing ? 'Detecting…' : 'Auto-Detect Ollama / LM Studio'}
        </button>
      </div>

      {/* Security Notice */}
      <div className="rounded-lg bg-emerald-950/30 border border-emerald-500/30 p-2.5 text-[11px] text-emerald-200 flex items-start gap-2">
        <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
        <span>
          <strong>Same MCP Security Gate:</strong> Every tool call routes through Studio&apos;s MCP policy. Local writes stay <em>Held</em> until you review/publish, and outward actions pause in <strong>Pending Approvals</strong> above.
        </span>
      </div>

      {(statusMsg || errorMsg) && (
        <div
          className={`rounded-lg p-2.5 text-xs flex items-center gap-2 border ${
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

      {/* Provider Settings */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
        <div className="sm:col-span-3">
          <label className="block text-[11px] font-semibold text-slate-300 mb-1">Provider</label>
          <select
            value={provider}
            onChange={(e) => {
              const p = e.target.value as LocalLlmProviderView;
              setProvider(p);
              if (p !== 'custom') setBaseUrl(PROVIDER_URLS[p]);
            }}
            className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
          >
            <option value="ollama">Ollama (localhost:11434)</option>
            <option value="lmstudio">LM Studio (localhost:1234)</option>
            <option value="custom">Custom OpenAI-Compatible</option>
          </select>
        </div>

        <div className="sm:col-span-4">
          <label className="block text-[11px] font-semibold text-slate-300 mb-1">Base URL</label>
          <input
            type="text"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="http://127.0.0.1:11434/v1"
            className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs font-mono text-white"
          />
        </div>

        <div className="sm:col-span-3">
          <label className="block text-[11px] font-semibold text-slate-300 mb-1">Model</label>
          {models.length > 0 ? (
            <select
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs font-mono text-white"
            >
              {models.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          ) : (
            <input
              type="text"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="e.g. qwen2.5:7b"
              className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs font-mono text-white"
            />
          )}
        </div>

        <div className="sm:col-span-2 flex gap-1.5">
          <button
            type="button"
            onClick={() => void handleFetchModels()}
            disabled={probing}
            title="Fetch models from Base URL"
            className="px-2.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 border border-slate-700"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${probing ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving}
            className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
          >
            <Save className="w-3.5 h-3.5" />
            Save
          </button>
        </div>
      </div>

      <label className="inline-flex items-center gap-2 text-[11px] text-slate-400 cursor-pointer">
        <input
          type="checkbox"
          checked={allowNonLoopback}
          onChange={(e) => setAllowNonLoopback(e.target.checked)}
          className="rounded border-slate-600 bg-slate-900 text-indigo-500"
        />
        Allow non-loopback LAN/remote OpenAI-compatible server (off by default — localhost only)
      </label>

      {/* Quick Prompt Chips */}
      <div className="flex flex-wrap gap-1.5 pt-1">
        {QUICK_PROMPTS.map((q) => (
          <button
            key={q}
            type="button"
            onClick={() => void sendMessage(q)}
            disabled={sending || !model.trim()}
            className="text-[11px] px-2.5 py-1 rounded-full bg-slate-950 hover:bg-slate-800 disabled:opacity-40 text-slate-300 border border-slate-800 hover:border-indigo-500/40 transition flex items-center gap-1"
          >
            <Sparkles className="w-3 h-3 text-amber-400 shrink-0" />
            <span className="truncate max-w-xs">{q}</span>
          </button>
        ))}
      </div>

      {/* Chat Transcript */}
      <div className="rounded-lg bg-slate-950 border border-slate-800 p-3 min-h-[180px] max-h-[360px] overflow-y-auto space-y-3">
        {messages.length === 0 ? (
          <div className="text-xs text-slate-500 flex items-center gap-2 py-6 justify-center">
            <Bot className="w-4 h-4 text-slate-600" />
            <span>Select a local model above and ask it to sync friends, draft posts, or search hubs.</span>
          </div>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              className={`rounded-lg p-2.5 text-xs space-y-1.5 ${
                m.role === 'user'
                  ? 'bg-indigo-950/40 border border-indigo-500/30 text-indigo-100 ml-8'
                  : 'bg-slate-900 border border-slate-800 text-slate-200 mr-8'
              }`}
            >
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                {m.role === 'user' ? 'You' : `Local LLM (${model || 'assistant'})`}
              </div>
              {m.toolTraces && m.toolTraces.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pb-1">
                  {m.toolTraces.map((tr, i) => (
                    <span
                      key={`${tr.name}-${i}`}
                      title={tr.summary}
                      className={`inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded border ${
                        tr.pendingApproval
                          ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                          : tr.ok
                            ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                            : 'bg-rose-500/15 border-rose-500/30 text-rose-300'
                      }`}
                    >
                      <Wrench className="w-2.5 h-2.5" />
                      {tr.name}
                      {tr.pendingApproval ? ' (awaiting approval)' : ''}
                    </span>
                  ))}
                </div>
              )}
              <div className="whitespace-pre-wrap leading-relaxed">{m.content}</div>
            </div>
          ))
        )}
      </div>

      {/* Prompt Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendMessage();
        }}
        className="flex gap-2"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={sending}
          placeholder={
            model.trim()
              ? 'Ask your local model to sync friends, draft a post, or search hubs…'
              : 'Auto-detect or enter a local model name above first…'
          }
          className="flex-1 px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-indigo-500"
        />
        <button
          type="submit"
          disabled={sending || !input.trim() || !model.trim()}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-xs font-semibold text-white transition"
        >
          <Send className="w-3.5 h-3.5" />
          {sending ? 'Thinking…' : 'Send'}
        </button>
      </form>
    </div>
  );
};
