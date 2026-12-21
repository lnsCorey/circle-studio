import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { KeyCipher } from '../security/keyVault';
import { checkSqliteFileIntegrity, StudioDatabase } from '../db/database';
import { MediaLibrary, optimizeLegacyPhotos } from './mediaLibrary';
import { StaticSiteGenerator } from './siteGenerator';
import { SitePublisher } from './publisher';
import { RingCrawler } from './ringCrawler';
import { RingService } from './ringService';
import { WebringHubService } from './webringHubService';
import { HubFeedService } from '../sync/hubFeed';
import {
  CreatePersonaInput,
  CreateWorkspaceInput,
  PersonaSummary,
  UpdateWorkspaceInput,
  WORKSPACE_COLORS,
  WorkspaceIntent,
  WorkspaceSummary,
} from '../../src/shared/schema';

interface StoredWorkspaceRecord {
  id: string;
  name: string;
  description?: string;
  intent: WorkspaceIntent;
  color: string;
  lastActivePersonaId?: string;
  createdAt: string;
}

interface StoredPersonaRecord {
  id: string;
  label: string;
  workspaceIds: string[];
  dbFileName: string;
  mediaDirName: string;
  createdAt: string;
}

interface StoredPersonaRegistry {
  /** Active workspace ID, or null for the "All Personas" view. */
  activeWorkspaceId: string | null;
  activePersonaId: string;
  workspaces: StoredWorkspaceRecord[];
  personas: StoredPersonaRecord[];
}

const VALID_WORKSPACE_INTENTS = new Set<WorkspaceIntent>(['social', 'agent-dev', 'community', 'hobby', 'custom']);
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function sanitizeIntent(raw: unknown): WorkspaceIntent {
  return typeof raw === 'string' && VALID_WORKSPACE_INTENTS.has(raw as WorkspaceIntent)
    ? (raw as WorkspaceIntent)
    : 'custom';
}

function sanitizeColor(raw: unknown, fallbackIndex = 0): string {
  if (typeof raw === 'string' && HEX_COLOR_RE.test(raw.trim())) return raw.trim();
  return WORKSPACE_COLORS[fallbackIndex % WORKSPACE_COLORS.length];
}

export interface ActivePersonaContext {
  persona: PersonaSummary;
  db: StudioDatabase;
  mediaLibrary: MediaLibrary;
  siteGenerator: StaticSiteGenerator;
  sitePublisher: SitePublisher;
  ringCrawler: RingCrawler;
  ringService: RingService;
  webringHubService: WebringHubService;
  hubFeedService: HubFeedService;
}

/**
 * Manages strictly compartmentalized online personas.
 * Each persona has its own isolated SQLite file, independent Ed25519 keypair,
 * dedicated media-store folder, and independent static-site export settings.
 */
export class PersonaManager {
  private registryPath: string;
  private registry: StoredPersonaRegistry;
  private activeContext: ActivePersonaContext | null = null;

  constructor(
    private userDataDir: string,
    private options: { keyCipher?: KeyCipher } = {}
  ) {
    if (!fs.existsSync(userDataDir)) {
      fs.mkdirSync(userDataDir, { recursive: true });
    }
    this.registryPath = path.join(userDataDir, 'personas.json');
    this.registry = this.loadOrInitRegistry();
    this.activatePersona(this.registry.activePersonaId);
  }

  private loadOrInitRegistry(): StoredPersonaRegistry {
    const now = new Date().toISOString();
    if (fs.existsSync(this.registryPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.registryPath, 'utf8')) as Partial<StoredPersonaRegistry> & {
          personas?: Array<Partial<StoredPersonaRecord> & { projectId?: string }>;
          workspaces?: Array<Partial<StoredWorkspaceRecord>>;
          // Legacy pre-rename draft fields (migrated seamlessly)
          projects?: Array<Partial<StoredWorkspaceRecord>>;
          activeProjectId?: string;
        };
        if (Array.isArray(parsed.personas) && parsed.personas.length > 0) {
          let mutated = false;

          // Normalize & deduplicate workspaces (migrating any pre-rename non-default projects)
          const seenWorkspaceIds = new Set<string>();
          const workspaces: StoredWorkspaceRecord[] = [];
          const rawWorkspaces = Array.isArray(parsed.workspaces)
            ? parsed.workspaces
            : Array.isArray(parsed.projects)
              ? ((mutated = true), parsed.projects.filter((p) => p && p.id !== 'default'))
              : [];

          for (const rawWs of rawWorkspaces) {
            if (!rawWs || typeof rawWs.id !== 'string' || !rawWs.id.trim()) {
              mutated = true;
              continue;
            }
            const wid = rawWs.id.trim();
            if (seenWorkspaceIds.has(wid)) {
              mutated = true;
              continue;
            }
            seenWorkspaceIds.add(wid);
            workspaces.push({
              id: wid,
              name: typeof rawWs.name === 'string' && rawWs.name.trim() ? rawWs.name.trim().slice(0, 80) : 'Untitled Workspace',
              ...(typeof rawWs.description === 'string' && rawWs.description.trim()
                ? { description: rawWs.description.trim().slice(0, 280) }
                : {}),
              intent: sanitizeIntent(rawWs.intent),
              color: sanitizeColor(rawWs.color, workspaces.length),
              ...(typeof rawWs.lastActivePersonaId === 'string' ? { lastActivePersonaId: rawWs.lastActivePersonaId } : {}),
              createdAt: typeof rawWs.createdAt === 'string' ? rawWs.createdAt : now,
            });
          }

          // Normalize personas and self-heal dangling/duplicate workspaceIds without moving files
          const rawPersonas: Array<Partial<StoredPersonaRecord> & { projectId?: string }> = parsed.personas;
          const personas: StoredPersonaRecord[] = rawPersonas
            .filter(
              (p): p is Partial<StoredPersonaRecord> & { id: string; dbFileName: string; mediaDirName: string; projectId?: string } =>
                Boolean(p && typeof p.id === 'string' && typeof p.dbFileName === 'string' && typeof p.mediaDirName === 'string')
            )
            .map((p) => {
              const candidateIds = Array.isArray(p.workspaceIds)
                ? p.workspaceIds
                : typeof p.projectId === 'string' && p.projectId !== 'default'
                  ? [p.projectId]
                  : [];
              const cleanedIds = Array.from(
                new Set(
                  candidateIds
                    .filter((x): x is string => typeof x === 'string')
                    .map((x) => x.trim())
                    .filter((x) => x && seenWorkspaceIds.has(x))
                )
              );
              if (
                !Array.isArray(p.workspaceIds) ||
                cleanedIds.length !== p.workspaceIds.length ||
                cleanedIds.some((id, idx) => p.workspaceIds![idx] !== id)
              ) {
                mutated = true;
              }
              return {
                id: p.id,
                label: typeof p.label === 'string' && p.label.trim() ? p.label : p.id,
                workspaceIds: cleanedIds,
                dbFileName: p.dbFileName,
                mediaDirName: p.mediaDirName,
                createdAt: typeof p.createdAt === 'string' ? p.createdAt : now,
              };
            });

          if (personas.length > 0) {
            const validActivePersona = personas.find((p) => p.id === parsed.activePersonaId) || personas[0];
            const rawActiveWs =
              parsed.activeWorkspaceId !== undefined
                ? parsed.activeWorkspaceId
                : typeof parsed.activeProjectId === 'string' && parsed.activeProjectId !== 'default'
                  ? parsed.activeProjectId
                  : null;
            const validActiveWorkspaceId =
              typeof rawActiveWs === 'string' && seenWorkspaceIds.has(rawActiveWs) ? rawActiveWs : null;
            if (validActiveWorkspaceId !== parsed.activeWorkspaceId || validActivePersona.id !== parsed.activePersonaId) {
              mutated = true;
            }

            // Repair lastActivePersonaId pointers that no longer belong to their workspace
            for (const ws of workspaces) {
              if (ws.lastActivePersonaId) {
                const stillMember = personas.some(
                  (p) => p.id === ws.lastActivePersonaId && p.workspaceIds.includes(ws.id)
                );
                if (!stillMember) {
                  delete ws.lastActivePersonaId;
                  mutated = true;
                }
              }
              if (!ws.lastActivePersonaId) {
                const firstInWs = personas.find((p) => p.workspaceIds.includes(ws.id));
                if (firstInWs) {
                  ws.lastActivePersonaId = validActivePersona.workspaceIds.includes(ws.id)
                    ? validActivePersona.id
                    : firstInWs.id;
                }
              }
            }

            const reg: StoredPersonaRegistry = {
              activeWorkspaceId: validActiveWorkspaceId,
              activePersonaId: validActivePersona.id,
              workspaces,
              personas,
            };
            if (mutated) this.saveRegistry(reg);
            return reg;
          }
        }
      } catch {
        // Fallback to default registry if corrupted
      }
    }

    const initial: StoredPersonaRegistry = {
      activeWorkspaceId: null,
      activePersonaId: 'default',
      workspaces: [],
      personas: [
        {
          id: 'default',
          label: 'Primary Persona',
          workspaceIds: [],
          dbFileName: 'webring-studio.sqlite',
          mediaDirName: 'media-store',
          createdAt: now,
        },
      ],
    };
    this.saveRegistry(initial);
    return initial;
  }

  private saveRegistry(reg: StoredPersonaRegistry = this.registry): void {
    fs.writeFileSync(this.registryPath, JSON.stringify(reg, null, 2), 'utf8');
  }

  private hydratePersonaSummary(record: StoredPersonaRecord, openDb?: StudioDatabase): PersonaSummary {
    const computeSummary = (db: StudioDatabase): PersonaSummary => {
      const p = db.getProfile();
      const albums = db.getAlbums();
      const photoCount = albums.reduce((sum, a) => sum + a.photos.length, 0);
      const itemCount = db.getItems().length;
      const friendCount = db.getFriends().length;
      return {
        id: record.id,
        label: record.label,
        workspaceIds: [...(record.workspaceIds || [])],
        displayName: p.displayName,
        handle: p.handle,
        siteUrl: p.siteUrl,
        did: p.did,
        avatarUrl: p.avatarUrl,
        theme: p.theme,
        ...(p.isAgent ? { isAgent: true } : {}),
        dbFileName: record.dbFileName,
        mediaDirName: record.mediaDirName,
        createdAt: record.createdAt,
        stats: {
          photoCount,
          itemCount,
          friendCount,
        },
      };
    };

    if (openDb) {
      return computeSummary(openDb);
    }

    const tempDb = new StudioDatabase(this.userDataDir, record.dbFileName, {
      keyCipher: this.options.keyCipher,
    });
    const summary = computeSummary(tempDb);
    tempDb.close();
    return summary;
  }

  private activatePersona(personaId: string): ActivePersonaContext {
    const record =
      this.registry.personas.find((p) => p.id === personaId) || this.registry.personas[0];

    if (this.activeContext && this.activeContext.persona.id === record.id) {
      this.activeContext.persona = this.hydratePersonaSummary(record, this.activeContext.db);
      return this.activeContext;
    }

    if (this.activeContext) {
      this.releaseActiveContext(this.activeContext);
      this.activeContext = null;
    }

    this.registry.activePersonaId = record.id;
    this.saveRegistry();
    this.activeContext = this.buildContext(record);
    return this.activeContext;
  }

  /**
   * Opens a persona's own database, media folder and services. Used for the active persona and
   * for background jobs on other personas, so both see exactly the same setup.
   */
  private buildContext(record: StoredPersonaRecord): ActivePersonaContext {
    const mediaStoreDir = path.join(this.userDataDir, record.mediaDirName);
    const defaultExportPath =
      record.id === 'default'
        ? path.join(this.userDataDir, 'exported-profile-site')
        : path.join(this.userDataDir, `exported-profile-site-${record.id}`);

    const db = new StudioDatabase(this.userDataDir, record.dbFileName, {
      defaultExportPath,
      keyCipher: this.options.keyCipher,
    });
    const siteGenerator = new StaticSiteGenerator(db, mediaStoreDir);
    const mediaLibrary = new MediaLibrary(mediaStoreDir);
    // One-time upgrade of photos imported before the Media Library (no-op afterwards). It runs in
    // the background (image work is in a worker) and never blocks opening a persona over a photo.
    void optimizeLegacyPhotos(db, mediaLibrary).catch(() => undefined);
    return {
      persona: this.hydratePersonaSummary(record, db),
      db,
      mediaLibrary,
      siteGenerator,
      sitePublisher: new SitePublisher(siteGenerator),
      ringCrawler: new RingCrawler(db),
      ringService: new RingService(db),
      webringHubService: new WebringHubService(db),
      hubFeedService: new HubFeedService(db),
    };
  }

  /**
   * Runs `fn` with its own short-lived context for a persona (its own database connection and
   * key), closed afterwards. Background jobs use this even for the active persona, so switching
   * personas mid-job can't close the database out from under them, and personas never share data.
   */
  public async withPersonaContext<T>(
    personaId: string,
    fn: (ctx: ActivePersonaContext) => Promise<T>
  ): Promise<T> {
    const record = this.registry.personas.find((p) => p.id === personaId);
    if (!record) {
      throw new Error(`Persona "${personaId}" not found`);
    }
    const ctx = this.buildContext(record);
    try {
      return await fn(ctx);
    } finally {
      ctx.db.close();
    }
  }

  /** Persona ids and labels without opening any database. */
  public listPersonaRecords(): Array<{ id: string; label: string; workspaceIds: string[]; dbFileName: string; mediaDirName: string; createdAt: string }> {
    return this.registry.personas.map((p) => ({
      id: p.id,
      label: p.label,
      workspaceIds: [...(p.workspaceIds || [])],
      dbFileName: p.dbFileName,
      mediaDirName: p.mediaDirName,
      createdAt: p.createdAt,
    }));
  }

  public getActiveWorkspaceId(): string | null {
    return this.registry.activeWorkspaceId ?? null;
  }

  public getPersonaWorkspaceIds(personaId: string): string[] {
    const rec = this.registry.personas.find((p) => p.id === personaId);
    return rec ? [...(rec.workspaceIds || [])] : [];
  }

  public isPersonaInWorkspace(personaId: string, workspaceId: string): boolean {
    const rec = this.registry.personas.find((p) => p.id === personaId);
    return Boolean(rec && rec.workspaceIds.includes(workspaceId));
  }

  public listWorkspaces(): {
    activeWorkspaceId: string | null;
    activeWorkspaceHasPersonas: boolean;
    workspaces: WorkspaceSummary[];
  } {
    const counts = new Map<string, number>();
    for (const p of this.registry.personas) {
      for (const wid of p.workspaceIds || []) {
        counts.set(wid, (counts.get(wid) || 0) + 1);
      }
    }
    const workspaces: WorkspaceSummary[] = this.registry.workspaces.map((ws) => ({
      id: ws.id,
      name: ws.name,
      ...(ws.description ? { description: ws.description } : {}),
      intent: ws.intent,
      color: ws.color,
      ...(ws.lastActivePersonaId ? { lastActivePersonaId: ws.lastActivePersonaId } : {}),
      createdAt: ws.createdAt,
      personaCount: counts.get(ws.id) || 0,
    }));
    const activeWorkspaceId = this.getActiveWorkspaceId();
    const activeWorkspaceHasPersonas =
      activeWorkspaceId === null
        ? this.registry.personas.length > 0
        : (counts.get(activeWorkspaceId) || 0) > 0;
    return {
      activeWorkspaceId,
      activeWorkspaceHasPersonas,
      workspaces,
    };
  }

  public createWorkspace(input: CreateWorkspaceInput): {
    created: WorkspaceSummary;
    activeWorkspaceId: string | null;
    activeWorkspaceHasPersonas: boolean;
    workspaces: WorkspaceSummary[];
    activePersonaId: string;
    personas: PersonaSummary[];
  } {
    const name = String(input.name || '').trim().slice(0, 80);
    if (!name) throw new Error('Workspace name is required.');
    const suffix = crypto.randomBytes(4).toString('hex');
    const id = `workspace-${suffix}`;
    const createdAt = new Date().toISOString();
    const record: StoredWorkspaceRecord = {
      id,
      name,
      ...(input.description && input.description.trim() ? { description: input.description.trim().slice(0, 280) } : {}),
      intent: sanitizeIntent(input.intent),
      color: sanitizeColor(input.color, this.registry.workspaces.length),
      createdAt,
    };
    this.registry.workspaces.push(record);

    if (Array.isArray(input.memberPersonaIds) && input.memberPersonaIds.length > 0) {
      for (const pid of input.memberPersonaIds) {
        const persona = this.registry.personas.find((p) => p.id === pid);
        if (persona) {
          if (!persona.workspaceIds.includes(id)) {
            persona.workspaceIds.push(id);
          }
          if (!record.lastActivePersonaId) record.lastActivePersonaId = persona.id;
        }
      }
    }

    this.registry.activeWorkspaceId = id;
    if (record.lastActivePersonaId) {
      this.activatePersona(record.lastActivePersonaId);
    } else {
      this.saveRegistry();
    }

    const wsList = this.listWorkspaces();
    const personaList = this.listPersonas();
    return {
      created: wsList.workspaces.find((w) => w.id === id)!,
      ...wsList,
      ...personaList,
    };
  }

  public updateWorkspace(
    workspaceId: string,
    patch: UpdateWorkspaceInput
  ): {
    updated: WorkspaceSummary;
    activeWorkspaceId: string | null;
    activeWorkspaceHasPersonas: boolean;
    workspaces: WorkspaceSummary[];
    activePersonaId: string;
    personas: PersonaSummary[];
  } {
    const ws = this.registry.workspaces.find((w) => w.id === workspaceId);
    if (!ws) throw new Error(`Workspace "${workspaceId}" not found.`);
    if (patch.name !== undefined) {
      const trimmed = patch.name.trim().slice(0, 80);
      if (!trimmed) throw new Error('Workspace name cannot be empty.');
      ws.name = trimmed;
    }
    if (patch.description !== undefined) {
      const desc = patch.description.trim().slice(0, 280);
      if (desc) ws.description = desc;
      else delete ws.description;
    }
    if (patch.intent !== undefined) ws.intent = sanitizeIntent(patch.intent);
    if (patch.color !== undefined) ws.color = sanitizeColor(patch.color);

    if (Array.isArray(patch.memberPersonaIds)) {
      const desired = new Set(patch.memberPersonaIds);
      for (const persona of this.registry.personas) {
        const isMember = persona.workspaceIds.includes(workspaceId);
        if (desired.has(persona.id) && !isMember) {
          persona.workspaceIds.push(workspaceId);
        } else if (!desired.has(persona.id) && isMember) {
          persona.workspaceIds = persona.workspaceIds.filter((id) => id !== workspaceId);
        }
      }
      if (ws.lastActivePersonaId && !this.isPersonaInWorkspace(ws.lastActivePersonaId, workspaceId)) {
        ws.lastActivePersonaId = this.registry.personas.find((m) => m.workspaceIds.includes(workspaceId))?.id;
      } else if (!ws.lastActivePersonaId) {
        ws.lastActivePersonaId = this.registry.personas.find((m) => m.workspaceIds.includes(workspaceId))?.id;
      }
      if (this.registry.activeWorkspaceId === workspaceId) {
        const activeRec = this.registry.personas.find((m) => m.id === this.registry.activePersonaId);
        if (!activeRec || !activeRec.workspaceIds.includes(workspaceId)) {
          const sibling = this.registry.personas.find((m) => m.workspaceIds.includes(workspaceId));
          if (sibling) {
            this.activatePersona(sibling.id);
          }
        }
      }
    }

    this.saveRegistry();
    const list = this.listWorkspaces();
    const personaList = this.listPersonas();
    return {
      updated: list.workspaces.find((w) => w.id === workspaceId)!,
      ...list,
      ...personaList,
    };
  }

  public switchWorkspace(workspaceId: string | null): {
    activeWorkspaceId: string | null;
    activeWorkspaceHasPersonas: boolean;
    workspaces: WorkspaceSummary[];
    activePersonaId: string;
    personas: PersonaSummary[];
  } {
    if (workspaceId === null || workspaceId === '') {
      this.registry.activeWorkspaceId = null;
      this.saveRegistry();
      return { ...this.listWorkspaces(), ...this.listPersonas() };
    }
    const ws = this.registry.workspaces.find((w) => w.id === workspaceId);
    if (!ws) throw new Error(`Workspace "${workspaceId}" not found.`);
    this.registry.activeWorkspaceId = ws.id;
    const members = this.registry.personas.filter((p) => p.workspaceIds.includes(ws.id));
    if (members.length > 0) {
      const target = members.find((p) => p.id === ws.lastActivePersonaId) || members[0];
      ws.lastActivePersonaId = target.id;
      this.activatePersona(target.id);
    } else {
      // Keep activeContext valid for main-process IPC invariants; renderer shows empty-workspace onboarding.
      this.saveRegistry();
    }
    return {
      ...this.listWorkspaces(),
      ...this.listPersonas(),
    };
  }

  public setPersonaWorkspaces(
    personaId: string,
    workspaceIds: string[]
  ): {
    activeWorkspaceId: string | null;
    activeWorkspaceHasPersonas: boolean;
    workspaces: WorkspaceSummary[];
    activePersonaId: string;
    personas: PersonaSummary[];
  } {
    const persona = this.registry.personas.find((p) => p.id === personaId);
    if (!persona) throw new Error(`Persona "${personaId}" not found.`);
    const validIds = new Set(this.registry.workspaces.map((w) => w.id));
    persona.workspaceIds = Array.from(
      new Set(workspaceIds.filter((id) => typeof id === 'string' && validIds.has(id)))
    );

    for (const ws of this.registry.workspaces) {
      if (ws.lastActivePersonaId === persona.id && !persona.workspaceIds.includes(ws.id)) {
        ws.lastActivePersonaId = this.registry.personas.find((m) => m.workspaceIds.includes(ws.id))?.id;
      } else if (!ws.lastActivePersonaId && persona.workspaceIds.includes(ws.id)) {
        ws.lastActivePersonaId = persona.id;
      }
    }

    if (
      this.registry.activeWorkspaceId &&
      this.registry.activePersonaId === persona.id &&
      !persona.workspaceIds.includes(this.registry.activeWorkspaceId)
    ) {
      const sibling = this.registry.personas.find((m) =>
        m.workspaceIds.includes(this.registry.activeWorkspaceId!)
      );
      if (sibling) {
        this.activatePersona(sibling.id);
      } else {
        this.saveRegistry();
      }
    } else {
      this.saveRegistry();
    }
    return { ...this.listWorkspaces(), ...this.listPersonas() };
  }

  public deleteWorkspace(
    workspaceId: string,
    options: { deleteExclusivePersonas?: boolean } = {}
  ): {
    removedPersonaIds: string[];
    activeWorkspaceId: string | null;
    activeWorkspaceHasPersonas: boolean;
    workspaces: WorkspaceSummary[];
    activePersonaId: string;
    personas: PersonaSummary[];
  } {
    const wsIdx = this.registry.workspaces.findIndex((w) => w.id === workspaceId);
    if (wsIdx === -1) throw new Error(`Workspace "${workspaceId}" not found.`);

    const exclusiveMembers = this.registry.personas.filter(
      (p) => p.workspaceIds.length === 1 && p.workspaceIds[0] === workspaceId
    );
    const removedPersonaIds: string[] = [];

    if (options.deleteExclusivePersonas) {
      if (exclusiveMembers.some((p) => p.id === 'default')) {
        throw new Error(
          'Cannot delete the primary default persona. Remove it from this workspace or delete the workspace without deleting personas.'
        );
      }
      if (this.registry.personas.length - exclusiveMembers.length < 1) {
        throw new Error('Cannot delete all remaining personas in Circle Studio.');
      }
      for (const member of exclusiveMembers) {
        this.deletePersona(member.id);
        removedPersonaIds.push(member.id);
      }
    }

    // Strip workspaceId from any remaining personas (shared or non-deleted)
    for (const p of this.registry.personas) {
      if (p.workspaceIds.includes(workspaceId)) {
        p.workspaceIds = p.workspaceIds.filter((id) => id !== workspaceId);
      }
    }

    const currentIdx = this.registry.workspaces.findIndex((w) => w.id === workspaceId);
    if (currentIdx !== -1) this.registry.workspaces.splice(currentIdx, 1);

    if (this.registry.activeWorkspaceId === workspaceId) {
      this.registry.activeWorkspaceId = null;
    }
    this.saveRegistry();

    return {
      removedPersonaIds,
      ...this.listWorkspaces(),
      ...this.listPersonas(),
    };
  }

  public getUserDataDir(): string {
    return this.userDataDir;
  }

  /**
   * Safely restores a persona's SQLite database from a verified backup file:
   * 1. Verifies backup integrity with PRAGMA integrity_check.
   * 2. Saves an automatic pre-restore safety snapshot of the current DB.
   * 3. Closes the live connection, replaces the .sqlite (clearing stale WAL/SHM), and reopens.
   */
  public restorePersonaDatabase(
    personaId: string,
    backupFilePath: string
  ): { safetySnapshotPath: string; personaId: string; personaLabel: string } {
    const record = this.registry.personas.find((p) => p.id === personaId);
    if (!record) throw new Error(`Persona "${personaId}" not found.`);

    const check = checkSqliteFileIntegrity(backupFilePath);
    if (!check.ok) {
      throw new Error(`Backup file failed SQLite integrity check: ${check.messages.join('; ')}`);
    }

    const safetyDir = path.join(this.userDataDir, 'pre-restore-backups');
    fs.mkdirSync(safetyDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const safeSlug = record.id.replace(/[^a-zA-Z0-9_-]/g, '');
    const safetySnapshotPath = path.join(safetyDir, `pre-restore-${safeSlug}-${stamp}.sqlite`);

    const wasActive = this.activeContext?.persona.id === personaId;
    if (wasActive && this.activeContext) {
      this.activeContext.db.vacuumInto(safetySnapshotPath);
      this.activeContext.db.close();
      this.activeContext = null;
    } else {
      const tempDb = new StudioDatabase(this.userDataDir, record.dbFileName, {
        keyCipher: this.options.keyCipher,
      });
      try {
        tempDb.vacuumInto(safetySnapshotPath);
      } finally {
        tempDb.close();
      }
    }

    const targetDbPath = path.join(this.userDataDir, record.dbFileName);
    for (const ext of ['-wal', '-shm']) {
      const sidecar = `${targetDbPath}${ext}`;
      if (fs.existsSync(sidecar)) fs.rmSync(sidecar, { force: true });
    }
    fs.copyFileSync(backupFilePath, targetDbPath);

    if (wasActive) {
      this.activatePersona(personaId);
    }

    return {
      safetySnapshotPath,
      personaId: record.id,
      personaLabel: record.label,
    };
  }

  /** How many calls are using each context that was active when they started (withActiveContext). */
  private contextsInUse = new Map<ActivePersonaContext, number>();
  /** Contexts that stopped being active while in use: closed when their last call finishes. */
  private closeWhenIdle = new Set<ActivePersonaContext>();

  /** Closes a context that's no longer active, or defers that until the calls using it finish. */
  private releaseActiveContext(ctx: ActivePersonaContext): void {
    if ((this.contextsInUse.get(ctx) || 0) > 0) {
      this.closeWhenIdle.add(ctx);
    } else {
      ctx.db.close();
    }
  }

  /**
   * Runs `fn` with the active persona's context, which stays usable (and stays that persona) for
   * the whole call even if the user switches persona meanwhile: its database is closed only once
   * the call finishes.
   */
  public async withActiveContext<T>(fn: (ctx: ActivePersonaContext) => Promise<T>): Promise<T> {
    const ctx = this.getActiveContext();
    this.contextsInUse.set(ctx, (this.contextsInUse.get(ctx) || 0) + 1);
    try {
      return await fn(ctx);
    } finally {
      const left = (this.contextsInUse.get(ctx) || 1) - 1;
      if (left > 0) {
        this.contextsInUse.set(ctx, left);
      } else {
        this.contextsInUse.delete(ctx);
        if (this.closeWhenIdle.delete(ctx)) ctx.db.close();
      }
    }
  }

  public getActiveContext(): ActivePersonaContext {
    if (!this.activeContext) {
      return this.activatePersona(this.registry.activePersonaId);
    }
    const record =
      this.registry.personas.find((p) => p.id === this.activeContext!.persona.id) ||
      this.registry.personas[0];
    this.activeContext.persona = this.hydratePersonaSummary(record, this.activeContext.db);
    return this.activeContext;
  }

  public getActivePersonaId(): string {
    return this.getActiveContext().persona.id;
  }

  public listPersonas(): { activePersonaId: string; personas: PersonaSummary[] } {
    const active = this.getActiveContext();
    const summaries = this.registry.personas.map((rec) =>
      rec.id === active.persona.id
        ? this.hydratePersonaSummary(rec, active.db)
        : this.hydratePersonaSummary(rec)
    );
    return {
      activePersonaId: active.persona.id,
      personas: summaries,
    };
  }

  public switchPersona(personaId: string): { activePersonaId: string; personas: PersonaSummary[] } {
    const target = this.registry.personas.find((p) => p.id === personaId);
    if (!target) {
      throw new Error(`Persona "${personaId}" not found`);
    }
    // If the active workspace doesn't contain target, switch to All Personas (null) or target's first workspace
    if (this.registry.activeWorkspaceId && !target.workspaceIds.includes(this.registry.activeWorkspaceId)) {
      this.registry.activeWorkspaceId = null;
    }
    if (this.registry.activeWorkspaceId) {
      const ws = this.registry.workspaces.find((w) => w.id === this.registry.activeWorkspaceId);
      if (ws) ws.lastActivePersonaId = target.id;
    }
    this.activatePersona(target.id);
    return this.listPersonas();
  }

  public createPersona(input: CreatePersonaInput): {
    created: PersonaSummary;
    activePersonaId: string;
    personas: PersonaSummary[];
  } {
    const suffix = crypto.randomBytes(4).toString('hex');
    const id = `persona-${suffix}`;
    const dbFileName = `${id}.sqlite`;
    const mediaDirName = `media-store-${id}`;
    const createdAt = new Date().toISOString();
    const defaultExportPath = path.join(this.userDataDir, `exported-profile-site-${id}`);
    const validWsIds = new Set(this.registry.workspaces.map((w) => w.id));
    const workspaceIds =
      input.workspaceIds !== undefined
        ? Array.from(new Set(input.workspaceIds.filter((wid) => validWsIds.has(wid))))
        : this.registry.activeWorkspaceId && validWsIds.has(this.registry.activeWorkspaceId)
          ? [this.registry.activeWorkspaceId]
          : [];

    const record: StoredPersonaRecord = {
      id,
      label: input.label.trim() || input.displayName.trim() || 'Secondary Persona',
      workspaceIds,
      dbFileName,
      mediaDirName,
      createdAt,
    };

    // Initialize isolated SQLite DB with a fresh Ed25519 keypair and clean slate
    const newDb = new StudioDatabase(this.userDataDir, dbFileName, {
      defaultExportPath,
      keyCipher: this.options.keyCipher,
      initialProfile: {
        siteUrl: input.siteUrl,
        handle: input.handle,
        displayName: input.displayName,
        tagline: input.tagline,
        bio: input.bio,
        avatarUrl: input.avatarUrl,
        theme: input.theme || 'neo-webring',
      },
    });
    newDb.close();

    this.registry.personas.push(record);
    this.registry.activePersonaId = id;
    for (const wid of workspaceIds) {
      const ws = this.registry.workspaces.find((w) => w.id === wid);
      if (ws) ws.lastActivePersonaId = id;
    }
    this.saveRegistry();

    const active = this.activatePersona(id);
    const list = this.listPersonas();
    return {
      created: active.persona,
      activePersonaId: list.activePersonaId,
      personas: list.personas,
    };
  }

  public updatePersonaLabel(
    personaId: string,
    label: string
  ): { activePersonaId: string; personas: PersonaSummary[] } {
    const rec = this.registry.personas.find((p) => p.id === personaId);
    if (rec && label.trim()) {
      rec.label = label.trim();
      this.saveRegistry();
    }
    return this.listPersonas();
  }

  public deletePersona(personaId: string): { activePersonaId: string; personas: PersonaSummary[] } {
    if (personaId === 'default' || this.registry.personas.length <= 1) {
      throw new Error('Cannot delete the primary or only remaining persona.');
    }
    const idx = this.registry.personas.findIndex((p) => p.id === personaId);
    if (idx === -1) {
      throw new Error(`Persona "${personaId}" not found.`);
    }

    const [removed] = this.registry.personas.splice(idx, 1);

    if (this.activeContext && this.activeContext.persona.id === personaId) {
      this.activeContext.db.close();
      this.activeContext = null;
    }

    // Delete isolated SQLite database files and media directory
    for (const ext of ['', '-wal', '-shm']) {
      const dbFile = path.join(this.userDataDir, `${removed.dbFileName}${ext}`);
      if (fs.existsSync(dbFile)) {
        try {
          fs.rmSync(dbFile, { force: true });
        } catch {
          // Ignore file lock races
        }
      }
    }

    const mediaDir = path.join(this.userDataDir, removed.mediaDirName);
    if (fs.existsSync(mediaDir)) {
      try {
        fs.rmSync(mediaDir, { recursive: true, force: true });
      } catch {
        // Ignore cleanup errors
      }
    }

    for (const ws of this.registry.workspaces) {
      if (ws.lastActivePersonaId === personaId) {
        const sibling = this.registry.personas.find((p) => p.workspaceIds.includes(ws.id));
        ws.lastActivePersonaId = sibling?.id;
      }
    }

    const nextActiveId =
      this.registry.activePersonaId === personaId
        ? (
            (this.registry.activeWorkspaceId
              ? this.registry.personas.find((p) => p.workspaceIds.includes(this.registry.activeWorkspaceId!))
              : undefined) || this.registry.personas[0]
          ).id
        : this.registry.activePersonaId;

    this.registry.activePersonaId = nextActiveId;
    this.saveRegistry();
    this.activatePersona(nextActiveId);

    return this.listPersonas();
  }

  public close(): void {
    if (this.activeContext) {
      this.activeContext.db.close();
      this.activeContext = null;
    }
  }

  public closeAll(): void {
    this.close();
  }
}

