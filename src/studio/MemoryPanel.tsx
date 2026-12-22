import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Bot,
  ExternalLink,
  Lock,
  Pin,
  Plus,
  Search,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';

export interface MemoryNoteView {
  id: string;
  title: string;
  content: string;
  tags: string[];
  sourceUrl?: string;
  relatedDid?: string;
  authorKind: 'human' | 'agent';
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export type MemoryCorpusView = 'own' | 'notes' | 'saved' | 'circle' | 'friends' | 'people';

export interface MemorySearchResultView {
  id: string;
  corpus: MemoryCorpusView;
  provenance:
    | 'own'
    | 'private-note'
    | 'saved-bookmark'
    | 'verified-circle'
    | 'verified-friend'
    | 'relationship';
  verified: boolean;
  title: string;
  snippet: string;
  tags: string[];
  canonicalUrl?: string;
  authorName?: string;
  authorSiteUrl?: string;
  createdAt: string;
  score: number;
}

export interface MemoryStatsView {
  ownPosts: number;
  privateNotes: number;
  savedBookmarks: number;
  circleFriends: number;
  totalFriends: number;
  verifiedFeedEntries: number;
  communities: number;
  topTags: Array<{ tag: string; count: number }>;
}

interface MemoryPanelProps {
  activePersonaId: string;
  onSearch: (opts: { query?: string; corpora?: MemoryCorpusView[]; tag?: string; limit?: number }) => Promise<MemorySearchResultView[]>;
  onGetStats: () => Promise<MemoryStatsView>;
  onListNotes: () => Promise<MemoryNoteView[]>;
  onCreateNote: (input: { title: string; content: string; tags: string[]; sourceUrl?: string; pinned?: boolean }) => Promise<MemoryNoteView>;
  onUpdateNote: (id: string, updates: { title?: string; content?: string; tags?: string[]; pinned?: boolean }) => Promise<unknown>;
  onDeleteNote: (id: string) => Promise<unknown>;
  onPromoteNote: (id: string) => Promise<unknown>;
  onOpenExternal: (url: string) => void;
  onNotify: (msg: string) => void;
}

const PROVENANCE_STYLE: Record<MemorySearchResultView['provenance'], { label: string; cls: string }> = {
  own: { label: 'My Post', cls: 'bg-indigo-500/20 text-indigo-300 border-indigo-500/30' },
  'private-note': { label: 'Private Note', cls: 'bg-amber-500/20 text-amber-200 border-amber-500/30' },
  'saved-bookmark': { label: 'Saved', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30' },
  'verified-circle': { label: '★ Your Circle', cls: 'bg-sky-500/20 text-sky-200 border-sky-500/30' },
  'verified-friend': { label: 'Friend', cls: 'bg-slate-700/80 text-slate-200 border-slate-600' },
  relationship: { label: 'Person', cls: 'bg-purple-500/20 text-purple-200 border-purple-500/30' },
};

export const MemoryPanel: React.FC<MemoryPanelProps> = ({
  activePersonaId,
  onSearch,
  onGetStats,
  onListNotes,
  onCreateNote,
  onUpdateNote,
  onDeleteNote,
  onPromoteNote,
  onOpenExternal,
  onNotify,
}) => {
  const [stats, setStats] = useState<MemoryStatsView | null>(null);
  const [notes, setNotes] = useState<MemoryNoteView[]>([]);
  const [query, setQuery] = useState('');
  const [corpusFilter, setCorpusFilter] = useState<'all' | MemoryCorpusView>('all');
  const [results, setResults] = useState<MemorySearchResultView[]>([]);
  const [searching, setSearching] = useState(false);

  // New private note composer
  const [noteTitle, setNoteTitle] = useState('');
  const [noteContent, setNoteContent] = useState('');
  const [noteTags, setNoteTags] = useState('');
  const [noteSourceUrl, setNoteSourceUrl] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  const loadAll = async () => {
    try {
      const [s, n] = await Promise.all([onGetStats(), onListNotes()]);
      setStats(s);
      setNotes(n);
    } catch {
      // ignore
    }
  };

  const runSearch = async (q = query, filter = corpusFilter) => {
    setSearching(true);
    try {
      const res = await onSearch({
        query: q.trim() || undefined,
        corpora: filter === 'all' ? undefined : [filter],
        limit: 40,
      });
      setResults(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err));
    } finally {
      setSearching(false);
    }
  };

  useEffect(() => {
    void loadAll();
    void runSearch('', 'all');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePersonaId]);

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteTitle.trim()) return;
    setSavingNote(true);
    try {
      const tags = noteTags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      await onCreateNote({
        title: noteTitle.trim(),
        content: noteContent,
        tags,
        sourceUrl: noteSourceUrl.trim() || undefined,
      });
      setNoteTitle('');
      setNoteContent('');
      setNoteTags('');
      setNoteSourceUrl('');
      await loadAll();
      await runSearch();
      onNotify('Saved private memory note locally (never published).');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingNote(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold flex items-center gap-2">
            <BookOpen className="w-6 h-6 text-indigo-400" /> Memory &amp; Private Notes
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            Unified local recall across your posts, private notes, saved bookmarks, <strong>★ Your Circle</strong>, and
            verified friends — accessible to both you and your local MCP AI agents.
          </p>
        </div>
        {stats && (
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-300">
              <strong>{stats.ownPosts}</strong> posts
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 text-amber-200">
              <strong>{stats.privateNotes}</strong> private notes
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 text-emerald-300">
              <strong>{stats.savedBookmarks}</strong> saved
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 text-sky-300">
              <strong>{stats.circleFriends}</strong> in circle
            </span>
          </div>
        )}
      </div>

      {/* Unified Memory Search */}
      <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 space-y-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runSearch();
          }}
          className="flex flex-wrap gap-2"
        >
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search your posts, private notes, saved items, circle, or friends…"
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={searching}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold disabled:opacity-50"
          >
            {searching ? 'Searching…' : 'Recall'}
          </button>
        </form>

        <div className="flex flex-wrap gap-1.5 text-xs">
          {(
            [
              ['all', 'All Memory'],
              ['notes', 'Private Notes'],
              ['own', 'My Posts'],
              ['saved', 'Saved'],
              ['circle', '★ Your Circle'],
              ['friends', 'Friends Feed'],
              ['people', 'People'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setCorpusFilter(id);
                void runSearch(query, id);
              }}
              className={`px-3 py-1 rounded-lg border transition ${
                corpusFilter === id
                  ? 'bg-indigo-600/20 border-indigo-500 text-indigo-200 font-semibold'
                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
          {results.length === 0 ? (
            <p className="text-xs text-slate-400 py-4 text-center">
              No matching memory artifacts found. Try another keyword or add a private note below.
            </p>
          ) : (
            results.map((r) => {
              const badge = PROVENANCE_STYLE[r.provenance];
              return (
                <div
                  key={`${r.corpus}:${r.id}`}
                  className="p-3 rounded-xl bg-slate-950 border border-slate-800/90 space-y-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className={`text-[10px] px-2 py-0.5 rounded-full border font-semibold ${badge.cls}`}>
                        {badge.label}
                      </span>
                      <span className="font-semibold text-sm text-slate-100 truncate">{r.title}</span>
                    </div>
                    {r.canonicalUrl && /^https?:\/\//i.test(r.canonicalUrl) && (
                      <button
                        type="button"
                        onClick={() => onOpenExternal(r.canonicalUrl!)}
                        className="text-[11px] text-indigo-400 hover:underline inline-flex items-center gap-1 shrink-0"
                      >
                        Open <ExternalLink className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                  <p className="text-xs text-slate-400 leading-relaxed">{r.snippet}</p>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                    {r.authorName && <span>{r.authorName}</span>}
                    {r.tags.slice(0, 5).map((t) => (
                      <span key={t} className="px-1.5 py-0.5 rounded bg-slate-900 text-slate-400">
                        #{t}
                      </span>
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Private Memory Notes (Local-only; never published) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form onSubmit={handleSaveNote} className="p-5 rounded-2xl bg-slate-900 border border-slate-800 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-sm flex items-center gap-2">
              <Lock className="w-4 h-4 text-amber-400" /> New Private Memory Note
            </h3>
            <span className="text-[11px] text-amber-300/80">Local-only · Never published</span>
          </div>
          <input
            type="text"
            value={noteTitle}
            onChange={(e) => setNoteTitle(e.target.value)}
            placeholder="Note title (e.g. Architecture decision, reading notes, meeting summary)…"
            className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white"
            required
          />
          <textarea
            rows={5}
            value={noteContent}
            onChange={(e) => setNoteContent(e.target.value)}
            placeholder="Markdown notes… stored in SQLite and included in encrypted .circlestudio-vault backups."
            className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono text-slate-200"
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              type="text"
              value={noteTags}
              onChange={(e) => setNoteTags(e.target.value)}
              placeholder="Tags (comma-separated)…"
              className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-200"
            />
            <input
              type="url"
              value={noteSourceUrl}
              onChange={(e) => setNoteSourceUrl(e.target.value)}
              placeholder="Optional source URL…"
              className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-200"
            />
          </div>
          <button
            type="submit"
            disabled={savingNote || !noteTitle.trim()}
            className="w-full px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            <Plus className="w-4 h-4" /> {savingNote ? 'Saving…' : 'Save Private Note'}
          </button>
        </form>

        <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 space-y-3">
          <h3 className="font-bold text-sm flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-indigo-400" /> Your Private Notes ({notes.length})
          </h3>
          <div className="space-y-2.5 max-h-[360px] overflow-y-auto pr-1">
            {notes.length === 0 ? (
              <p className="text-xs text-slate-400 py-8 text-center">
                No private notes yet. Create one here or let an AI agent save working memory via MCP (
                <code>webring_save_memory_note</code>).
              </p>
            ) : (
              notes.map((n) => (
                <div key={n.id} className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        {n.pinned && <Pin className="w-3 h-3 text-amber-400 shrink-0" />}
                        {n.authorKind === 'agent' && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300">
                            <Bot className="w-3 h-3" /> Agent
                          </span>
                        )}
                        <span className="font-semibold text-sm text-slate-100 truncate">{n.title}</span>
                      </div>
                      {n.content && (
                        <p className="text-xs text-slate-400 mt-1 whitespace-pre-wrap line-clamp-4">{n.content}</p>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-800/80 text-[11px]">
                    <div className="flex flex-wrap gap-1">
                      {n.tags.map((t) => (
                        <span key={t} className="px-1.5 py-0.5 rounded bg-slate-900 text-slate-400">
                          #{t}
                        </span>
                      ))}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={async () => {
                          await onUpdateNote(n.id, { pinned: !n.pinned });
                          await loadAll();
                        }}
                        className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300"
                        title={n.pinned ? 'Unpin note' : 'Pin note'}
                      >
                        {n.pinned ? 'Unpin' : 'Pin'}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          if (!window.confirm(`Promote "${n.title}" into a public Wall Post?`)) return;
                          await onPromoteNote(n.id);
                          await loadAll();
                          onNotify(`Promoted "${n.title}" to a public Wall Post (publish to push live).`);
                        }}
                        className="px-2 py-1 rounded bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/30 text-emerald-300 inline-flex items-center gap-1"
                        title="Promote to public Wall Post"
                      >
                        <Send className="w-3 h-3" /> Promote
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await onDeleteNote(n.id);
                          await loadAll();
                          await runSearch();
                        }}
                        className="p-1 rounded bg-slate-800 hover:bg-rose-950/60 text-slate-400 hover:text-rose-300"
                        title="Delete private note"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
