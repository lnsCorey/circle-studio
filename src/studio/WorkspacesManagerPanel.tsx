import React, { useState } from 'react';
import {
  Check,
  Copy,
  FolderKanban,
  KeyRound,
  Lock,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  CreateWorkspaceInput,
  PersonaSummary,
  UpdateWorkspaceInput,
  WORKSPACE_COLORS,
  WORKSPACE_INTENT_LABELS,
  WorkspaceIntent,
  WorkspaceScopedMcpTokenSummary,
  WorkspaceSummary,
} from '../shared/schema';
import { GUILD_PRESETS, GuildPresetId } from '../shared/guildPresets';

const INTENTS: WorkspaceIntent[] = ['social', 'agent-dev', 'community', 'hobby', 'custom'];

/**
 * Compact Workspace Context Bar shown in the sidebar above Active Persona whenever at least one
 * Workspace exists (progressive disclosure: users with 0 Workspaces see zero extra chrome).
 * Supports switching between "All Personas" (null) and any specific Workspace.
 */
export function WorkspaceContextBar(props: {
  workspaces: WorkspaceSummary[];
  activeWorkspaceId: string | null;
  totalPersonaCount: number;
  onSwitchWorkspace: (workspaceId: string | null) => Promise<void>;
  onOpenManageWorkspaces: () => void;
}) {
  if (props.workspaces.length === 0) return null;
  const active = props.activeWorkspaceId
    ? props.workspaces.find((w) => w.id === props.activeWorkspaceId) || null
    : null;
  return (
    <div
      className="p-2.5 border-b border-slate-800 bg-slate-950/80 space-y-1.5 shrink-0"
      style={active ? { borderLeft: `3px solid ${active.color || WORKSPACE_COLORS[0]}` } : undefined}
    >
      <div className="flex items-center justify-between gap-1.5">
        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5 min-w-0">
          {active && (
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: active.color || WORKSPACE_COLORS[0] }}
              aria-hidden
            />
          )}
          <span className="truncate">Workspace</span>
          {active && active.intent !== 'custom' && (
            <span className="text-[9px] px-1.5 py-0.2 rounded bg-slate-800 text-slate-300 font-medium shrink-0">
              {WORKSPACE_INTENT_LABELS[active.intent]}
            </span>
          )}
        </span>
        <button
          type="button"
          onClick={props.onOpenManageWorkspaces}
          className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold transition shrink-0"
          title="Create, edit, or organize local Workspaces"
        >
          Manage
        </button>
      </div>
      <select
        aria-label="Switch Active Workspace"
        value={props.activeWorkspaceId || ''}
        onChange={(e) => void props.onSwitchWorkspace(e.target.value || null)}
        className="w-full px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs font-semibold text-white focus:outline-none focus:border-indigo-500"
      >
        <option value="">All Personas ({props.totalPersonaCount})</option>
        {props.workspaces.map((ws) => (
          <option key={ws.id} value={ws.id}>
            {ws.name} ({ws.personaCount})
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * Full Manage Workspaces view rendered inside the Personas & Workspaces modal.
 * Supports 0-or-more (M:N) persona membership: any persona can belong to 0, 1, or multiple Workspaces.
 */
export function WorkspacesManagerSection(props: {
  workspaces: WorkspaceSummary[];
  activeWorkspaceId: string | null;
  personas: PersonaSummary[];
  onSwitchWorkspace: (workspaceId: string | null) => Promise<void>;
  onCreateWorkspace: (input: CreateWorkspaceInput) => Promise<void>;
  onUpdateWorkspace: (workspaceId: string, patch: UpdateWorkspaceInput) => Promise<void>;
  onDeleteWorkspace: (
    workspaceId: string,
    options: { deleteExclusivePersonas?: boolean }
  ) => Promise<void>;
  onApplyGuildPreset?: (input: {
    presetId: GuildPresetId;
    createWorkspace?: boolean;
    workspaceName?: string;
    createCompanionPersonas?: boolean;
  }) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [intent, setIntent] = useState<WorkspaceIntent>('social');
  const [color, setColor] = useState<string>(WORKSPACE_COLORS[1]);
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editIntent, setEditIntent] = useState<WorkspaceIntent>('custom');
  const [editColor, setEditColor] = useState<string>(WORKSPACE_COLORS[0]);
  const [editMemberIds, setEditMemberIds] = useState<string[]>([]);

  const [deletingWs, setDeletingWs] = useState<WorkspaceSummary | null>(null);
  const [deleteMode, setDeleteMode] = useState<'keep' | 'cascade'>('keep');
  const [confirmName, setConfirmName] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const toggleCreateMember = (id: string) => {
    setMemberIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setCreating(true);
    try {
      await props.onCreateWorkspace({
        name: name.trim(),
        description: description.trim() || undefined,
        intent,
        color,
        memberPersonaIds: memberIds.length > 0 ? memberIds : undefined,
      });
      setName('');
      setDescription('');
      setMemberIds([]);
    } finally {
      setCreating(false);
    }
  };

  const startEdit = (ws: WorkspaceSummary) => {
    setEditingId(ws.id);
    setEditName(ws.name);
    setEditDesc(ws.description || '');
    setEditIntent(ws.intent);
    setEditColor(ws.color || WORKSPACE_COLORS[0]);
    setEditMemberIds(props.personas.filter((p) => (p.workspaceIds || []).includes(ws.id)).map((p) => p.id));
  };

  const toggleEditMember = (id: string) => {
    setEditMemberIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const saveEdit = async (workspaceId: string) => {
    if (!editName.trim()) return;
    await props.onUpdateWorkspace(workspaceId, {
      name: editName.trim(),
      description: editDesc.trim(),
      intent: editIntent,
      color: editColor,
      memberPersonaIds: editMemberIds,
    });
    setEditingId(null);
  };

  const openDelete = (ws: WorkspaceSummary) => {
    setDeletingWs(ws);
    setDeleteMode('keep');
    setConfirmName('');
    setDeleteError(null);
  };

  const confirmDelete = async () => {
    if (!deletingWs) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await props.onDeleteWorkspace(deletingWs.id, {
        deleteExclusivePersonas: deleteMode === 'cascade',
      });
      setDeletingWs(null);
    } catch (err: unknown) {
      setDeleteError(err instanceof Error ? err.message : String(err));
    } finally {
      setDeleting(false);
    }
  };

  const deletingExclusive = deletingWs
    ? props.personas.filter((p) => (p.workspaceIds || []).length === 1 && p.workspaceIds[0] === deletingWs.id)
    : [];
  const deletingShared = deletingWs
    ? props.personas.filter((p) => (p.workspaceIds || []).length > 1 && p.workspaceIds.includes(deletingWs.id))
    : [];
  const exclusiveContainsDefault = deletingExclusive.some((p) => p.id === 'default');
  const wouldDeleteAllPersonas = props.personas.length - deletingExclusive.length < 1;

  return (
    <div className="space-y-4">
      <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800 text-xs text-slate-300 flex items-start gap-2.5">
        <Lock className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
        <div className="space-y-0.5">
          <span className="inline-flex items-center gap-1.5 font-bold text-emerald-300">
            Local to Studio
          </span>
          <p className="text-slate-400 leading-relaxed">
            Workspaces are strictly local to Circle Studio. A persona can belong to 0, 1, or multiple
            Workspaces—and Workspace names, colors, and groupings are never exported to your website,{' '}
            <code>profile.json</code>, <code>did.json</code>, or peer feeds.
          </p>
        </div>
      </div>

      {/* All Personas quick-switch row */}
      <div
        className={`p-3 rounded-xl border flex items-center justify-between gap-3 ${
          props.activeWorkspaceId === null
            ? 'bg-indigo-950/25 border-indigo-500/50'
            : 'bg-slate-950/60 border-slate-800'
        }`}
      >
        <div className="flex items-center gap-2">
          <span className="font-bold text-sm text-white">All Personas</span>
          <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-900 text-slate-400 border border-slate-800">
            {props.personas.length} {props.personas.length === 1 ? 'persona' : 'personas'}
          </span>
          {props.activeWorkspaceId === null && (
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-bold">
              ACTIVE
            </span>
          )}
        </div>
        {props.activeWorkspaceId !== null && (
          <button
            type="button"
            onClick={() => void props.onSwitchWorkspace(null)}
            className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
          >
            Show All
          </button>
        )}
      </div>

      {/* Existing Workspaces List */}
      {props.workspaces.length > 0 && (
        <div className="space-y-2.5">
          {props.workspaces.map((ws) => {
            const isActive = ws.id === props.activeWorkspaceId;
            const isEditing = editingId === ws.id;
            return (
              <div
                key={ws.id}
                className={`p-3.5 rounded-xl border transition ${
                  isActive ? 'bg-indigo-950/25 border-indigo-500/50' : 'bg-slate-950/70 border-slate-800'
                }`}
                style={{ borderLeft: `4px solid ${ws.color || WORKSPACE_COLORS[0]}` }}
              >
                {isEditing ? (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        placeholder="Workspace name"
                        className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                      />
                      <select
                        value={editIntent}
                        onChange={(e) => setEditIntent(e.target.value as WorkspaceIntent)}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                      >
                        {INTENTS.map((i) => (
                          <option key={i} value={i}>{WORKSPACE_INTENT_LABELS[i]}</option>
                        ))}
                      </select>
                    </div>
                    <input
                      type="text"
                      value={editDesc}
                      onChange={(e) => setEditDesc(e.target.value)}
                      placeholder="Optional short description"
                      className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                    />
                    {props.personas.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="text-[11px] text-slate-400">
                          Personas in this Workspace (personas can belong to multiple Workspaces):
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {props.personas.map((p) => {
                            const selected = editMemberIds.includes(p.id);
                            const otherCount = (p.workspaceIds || []).filter((id) => id !== ws.id).length;
                            return (
                              <button
                                key={p.id}
                                type="button"
                                onClick={() => toggleEditMember(p.id)}
                                className={`px-2 py-1 rounded-lg text-[11px] border transition ${
                                  selected
                                    ? 'bg-indigo-600/30 border-indigo-400 text-indigo-200 font-semibold'
                                    : 'bg-slate-900 border-slate-800 text-slate-400 hover:border-slate-700'
                                }`}
                              >
                                {selected ? '✓ ' : '+ '}
                                {p.label}
                                {otherCount > 0 && (
                                  <span className="text-[10px] text-slate-400 ml-1">
                                    (+{otherCount} other)
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        {WORKSPACE_COLORS.map((c) => (
                          <button
                            key={c}
                            type="button"
                            onClick={() => setEditColor(c)}
                            className={`w-5 h-5 rounded-full border-2 ${editColor === c ? 'border-white scale-110' : 'border-transparent'}`}
                            style={{ backgroundColor: c }}
                            aria-label={`Color ${c}`}
                          />
                        ))}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-300 text-xs"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => void saveEdit(ws.id)}
                          className="px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-700 text-white text-xs font-semibold"
                        >
                          Save
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: ws.color || WORKSPACE_COLORS[0] }}
                          aria-hidden
                        />
                        <span className="font-bold text-sm text-white">{ws.name}</span>
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 font-medium">
                          {WORKSPACE_INTENT_LABELS[ws.intent]}
                        </span>
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-900 text-slate-400 border border-slate-800">
                          {ws.personaCount} {ws.personaCount === 1 ? 'persona' : 'personas'}
                        </span>
                        {isActive && (
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-bold">
                            ACTIVE
                          </span>
                        )}
                      </div>
                      {ws.description && <p className="text-xs text-slate-400">{ws.description}</p>}
                      <p className="text-[10px] text-slate-400 font-mono">ID: {ws.id}</p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {!isActive && (
                        <button
                          type="button"
                          onClick={() => void props.onSwitchWorkspace(ws.id)}
                          className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
                        >
                          Switch
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => startEdit(ws)}
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
                        title="Edit workspace & member personas"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openDelete(ws)}
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-950/60 text-slate-400 hover:text-rose-300"
                        title="Delete workspace"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Safe Delete Workspace Confirmation Card */}
      {deletingWs && (
        <div className="p-4 rounded-xl bg-rose-950/25 border border-rose-500/40 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <h4 className="font-bold text-rose-200 flex items-center gap-1.5">
              <Trash2 className="w-4 h-4 text-rose-400" />
              Delete Workspace "{deletingWs.name}"
            </h4>
            <button
              type="button"
              aria-label="Cancel workspace deletion"
              onClick={() => setDeletingWs(null)}
              className="p-1 rounded hover:bg-slate-800 text-slate-400"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="space-y-2">
            <label className="flex items-start gap-2 p-2.5 rounded-lg bg-slate-950/70 border border-slate-800 cursor-pointer">
              <input
                type="radio"
                name="deleteWorkspaceMode"
                checked={deleteMode === 'keep'}
                onChange={() => setDeleteMode('keep')}
                className="mt-0.5"
              />
              <div className="space-y-1 flex-1">
                <span className="font-semibold text-slate-100 block">
                  Remove Workspace only — keep all personas (Safe — recommended)
                </span>
                <span className="text-slate-400 block">
                  Deletes only the local Workspace grouping and revokes any tokens scoped to it. All
                  personas keep their SQLite databases, Ed25519 keys, DIDs, and other Workspaces.
                </span>
              </div>
            </label>

            {deletingExclusive.length > 0 && (
              <label
                className={`flex items-start gap-2 p-2.5 rounded-lg bg-slate-950/70 border border-slate-800 ${
                  exclusiveContainsDefault || wouldDeleteAllPersonas ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
                }`}
              >
                <input
                  type="radio"
                  name="deleteWorkspaceMode"
                  disabled={exclusiveContainsDefault || wouldDeleteAllPersonas}
                  checked={deleteMode === 'cascade'}
                  onChange={() => setDeleteMode('cascade')}
                  className="mt-0.5"
                />
                <div className="space-y-1 flex-1">
                  <span className="font-semibold text-rose-300 block">
                    Delete Workspace and permanently delete {deletingExclusive.length} exclusive{' '}
                    {deletingExclusive.length === 1 ? 'persona' : 'personas'} locally
                  </span>
                  {exclusiveContainsDefault ? (
                    <span className="text-amber-300 block">
                      Unavailable because the primary default persona belongs exclusively to this Workspace.
                    </span>
                  ) : wouldDeleteAllPersonas ? (
                    <span className="text-amber-300 block">
                      Unavailable because Studio must keep at least one persona.
                    </span>
                  ) : (
                    <span className="text-slate-400 block">
                      Deletes local SQLite databases and media folders for:{' '}
                      {deletingExclusive.map((m) => m.label).join(', ')}.
                      {deletingShared.length > 0 && (
                        <> Shared personas kept untouched: {deletingShared.map((m) => m.label).join(', ')}.</>
                      )}
                    </span>
                  )}
                </div>
              </label>
            )}
          </div>

          {deleteMode === 'cascade' && (
            <div>
              <label className="block text-[11px] text-rose-200 mb-1">
                Type <strong>{deletingWs.name}</strong> to confirm permanent deletion:
              </label>
              <input
                type="text"
                value={confirmName}
                onChange={(e) => setConfirmName(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-rose-500/40 text-xs text-white"
              />
            </div>
          )}

          {deleteError && <p className="text-rose-300 font-medium">{deleteError}</p>}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setDeletingWs(null)}
              className="px-3 py-1.5 rounded-lg bg-slate-800 text-slate-300 font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={
                deleting || (deleteMode === 'cascade' && confirmName.trim() !== deletingWs.name.trim())
              }
              onClick={() => void confirmDelete()}
              className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white font-semibold"
            >
              {deleting ? 'Deleting…' : deleteMode === 'cascade' ? 'Delete Workspace & Exclusive Personas' : 'Remove Workspace'}
            </button>
          </div>
        </div>
      )}

      {/* Create New Workspace Form */}
      <form onSubmit={handleCreate} className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 space-y-3">
        <h4 className="text-xs font-bold uppercase tracking-wider text-indigo-300 flex items-center gap-1.5">
          <Plus className="w-3.5 h-3.5" />
          Create New Workspace
        </h4>

        {props.onApplyGuildPreset && (
          <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-800 space-y-2">
            <div className="text-[11px] font-semibold text-slate-300">
              Quick-start from a Knowledge Guild Preset
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {GUILD_PRESETS.filter((p) => p.id !== 'personal-web').map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  disabled={creating}
                  onClick={async () => {
                    setCreating(true);
                    try {
                      await props.onApplyGuildPreset!({
                        presetId: preset.id,
                        createWorkspace: true,
                        createCompanionPersonas: preset.id === 'ttrpg-guild',
                      });
                    } finally {
                      setCreating(false);
                    }
                  }}
                  className="text-left p-2.5 rounded-lg bg-slate-950 hover:bg-indigo-950/40 border border-slate-800 hover:border-indigo-500/40 transition space-y-0.5 disabled:opacity-50"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-bold text-white">{preset.name}</span>
                    <span className="text-[10px] text-indigo-300 font-semibold">{preset.badge}</span>
                  </div>
                  <p className="text-[10px] text-slate-400 leading-snug">{preset.tagline}</p>
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Workspace Name *</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Webring Suite, Rug Hooking, Gaming"
              className="w-full px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Intent / Focus</label>
            <select
              value={intent}
              onChange={(e) => setIntent(e.target.value as WorkspaceIntent)}
              className="w-full px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white focus:border-indigo-500 focus:outline-none"
            >
              {INTENTS.map((i) => (
                <option key={i} value={i}>{WORKSPACE_INTENT_LABELS[i]}</option>
              ))}
            </select>
          </div>
        </div>
        <div>
          <label className="block text-[11px] text-slate-400 mb-1">Description (optional)</label>
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What is this group of personas for?"
            className="w-full px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white focus:border-indigo-500 focus:outline-none"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-slate-400">Accent:</span>
          {WORKSPACE_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setColor(c)}
              className={`w-5 h-5 rounded-full border-2 transition ${color === c ? 'border-white scale-110' : 'border-transparent'}`}
              style={{ backgroundColor: c }}
              aria-label={`Accent ${c}`}
            />
          ))}
        </div>
        {props.personas.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-[11px] text-slate-400">
              Select personas to include in this Workspace (they keep any other Workspaces they belong to):
            </p>
            <div className="flex flex-wrap gap-1.5">
              {props.personas.map((p) => {
                const selected = memberIds.includes(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => toggleCreateMember(p.id)}
                    className={`px-2 py-1 rounded-lg text-[11px] border transition ${
                      selected
                        ? 'bg-indigo-600/30 border-indigo-400 text-indigo-200 font-semibold'
                        : 'bg-slate-900 border-slate-800 text-slate-400 hover:border-slate-700'
                    }`}
                  >
                    {selected ? '✓ ' : '+ '}
                    {p.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        <button
          type="submit"
          disabled={creating || !name.trim()}
          className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-xs font-semibold transition flex items-center gap-1.5"
        >
          <FolderKanban className="w-3.5 h-3.5" />
          {creating ? 'Creating…' : 'Create Workspace'}
        </button>
      </form>
    </div>
  );
}

/**
 * Workspace-Scoped MCP Token manager rendered inside the AI Agent (MCP) tab.
 */
export function WorkspaceScopedTokensPanel(props: {
  workspaces: WorkspaceSummary[];
  activeWorkspaceId: string | null;
  endpointUrl?: string;
  tokens: WorkspaceScopedMcpTokenSummary[];
  onCreateToken: (
    workspaceId: string,
    label?: string
  ) => Promise<{ summary: WorkspaceScopedMcpTokenSummary; accessToken: string }>;
  onRevokeToken: (tokenId: string) => Promise<void>;
  onCopyText: (text: string) => Promise<boolean>;
}) {
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState(
    props.activeWorkspaceId || props.workspaces[0]?.id || ''
  );
  const [label, setLabel] = useState('');
  const [creating, setCreating] = useState(false);
  const [newlyCreated, setNewlyCreated] = useState<{ workspaceName: string; accessToken: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const effectiveWsId = props.workspaces.some((w) => w.id === selectedWorkspaceId)
    ? selectedWorkspaceId
    : props.workspaces[0]?.id || '';

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveWsId) return;
    setCreating(true);
    try {
      const res = await props.onCreateToken(effectiveWsId, label.trim() || undefined);
      const wsName = props.workspaces.find((w) => w.id === effectiveWsId)?.name || effectiveWsId;
      setNewlyCreated({ workspaceName: wsName, accessToken: res.accessToken });
      setLabel('');
      setCopied(false);
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800 space-y-3">
      <div>
        <h4 className="text-sm font-bold text-white flex items-center gap-1.5">
          <ShieldCheck className="w-4 h-4 text-emerald-400" />
          Workspace-Scoped MCP Tokens
        </h4>
        <p className="text-xs text-slate-400 mt-0.5">
          Jail an AI agent or team to a single Workspace. A workspace-scoped token can only list, read,
          and act on personas assigned to that Workspace—never personas outside it.
        </p>
      </div>

      {props.workspaces.length === 0 ? (
        <p className="text-xs text-slate-400 italic">
          Create a Workspace in the Personas & Workspaces manager to generate workspace-scoped MCP tokens.
        </p>
      ) : (
        <form onSubmit={handleGenerate} className="flex flex-wrap items-end gap-2">
          <div className="flex-1 min-w-[160px]">
            <label className="block text-[11px] text-slate-400 mb-1">Workspace</label>
            <select
              value={effectiveWsId}
              onChange={(e) => setSelectedWorkspaceId(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-white"
            >
              {props.workspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name} ({w.personaCount})
                </option>
              ))}
            </select>
          </div>
          <div className="flex-1 min-w-[160px]">
            <label className="block text-[11px] text-slate-400 mb-1">Token Label (optional)</label>
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. Antigravity Webring Team"
              className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-white"
            />
          </div>
          <button
            type="submit"
            disabled={creating || !effectiveWsId}
            className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1.5"
          >
            <KeyRound className="w-3.5 h-3.5" />
            {creating ? 'Generating…' : 'Generate Scoped Token'}
          </button>
        </form>
      )}

      {newlyCreated && (
        <div className="p-3 rounded-xl bg-emerald-950/30 border border-emerald-500/40 text-xs space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-emerald-300">
              New token for "{newlyCreated.workspaceName}" — copy it now (shown once)
            </span>
            <button
              type="button"
              aria-label="Dismiss new token notice"
              onClick={() => setNewlyCreated(null)}
              className="text-slate-400 hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="flex items-center gap-2">
            <code className="flex-1 px-2.5 py-1.5 rounded bg-slate-950 border border-slate-800 text-[11px] text-emerald-200 font-mono truncate">
              Bearer {newlyCreated.accessToken}
            </code>
            <button
              type="button"
              onClick={async () => {
                const ok = await props.onCopyText(newlyCreated.accessToken);
                if (ok) setCopied(true);
              }}
              className="px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1 shrink-0"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy Token'}
            </button>
          </div>
        </div>
      )}

      {props.tokens.length > 0 && (
        <div className="space-y-1.5">
          {props.tokens.map((tok) => {
            const ws = props.workspaces.find((w) => w.id === tok.workspaceId);
            return (
              <div
                key={tok.id}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs"
              >
                <div className="min-w-0 flex items-center gap-2 flex-wrap">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: ws?.color || WORKSPACE_COLORS[0] }}
                    aria-hidden
                  />
                  <span className="font-semibold text-white truncate">{tok.label}</span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                    {ws?.name || tok.workspaceId}
                  </span>
                  <span className="text-[10px] font-mono text-slate-400">{tok.tokenHint}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void props.onRevokeToken(tok.id)}
                  className="px-2 py-1 rounded bg-slate-800 hover:bg-rose-950/60 text-slate-300 hover:text-rose-300 text-[11px] font-medium shrink-0"
                >
                  Revoke
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
