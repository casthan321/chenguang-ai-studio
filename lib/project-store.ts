import type { StudioDocument } from "./studio-types";

export const PROJECT_INDEX_KEY = "chenguang-studio-project-index-v1";
export const LEGACY_PROJECTS_KEY = "chenguang-studio-projects";

const DATABASE_NAME = "chenguang-studio";
const DATABASE_VERSION = 2;
const OBJECT_STORE = "projects";
const VERSION_OBJECT_STORE = "project-versions";
export const PROJECT_VERSION_LIMIT = 20;

export interface StoredProject {
  id: string;
  title: string;
  updatedAt: string;
  templateId: string;
  document: StudioDocument;
}

export interface ProjectSummary {
  id: string;
  title: string;
  updatedAt: string;
  templateId: string;
  slideCount: number;
  centralTakeaway: string;
  qaScore: number;
}

export interface ProjectVersionCheckpoint {
  id: string;
  projectId: string;
  label: string;
  createdAt: string;
  sourceRevision: string;
  templateId: string;
  byteSize: number;
  document: StudioDocument;
}

export interface ProjectVersionSummary {
  id: string;
  projectId: string;
  label: string;
  createdAt: string;
  sourceRevision: string;
  templateId: string;
  byteSize: number;
  slideCount: number;
}

export interface ProjectBackend {
  getAll(): Promise<StoredProject[]>;
  get(id: string): Promise<StoredProject | undefined>;
  put(project: StoredProject): Promise<void>;
  delete(id: string): Promise<void>;
  getVersions?(projectId: string): Promise<ProjectVersionCheckpoint[]>;
  getVersion?(id: string): Promise<ProjectVersionCheckpoint | undefined>;
  putVersion?(version: ProjectVersionCheckpoint): Promise<void>;
  deleteVersion?(id: string): Promise<void>;
}

export interface LightweightStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface ProjectStoreInitialization {
  summaries: ProjectSummary[];
  migrated: number;
  persistent: boolean;
  warning?: string;
}

export interface ProjectSaveResult {
  summary: ProjectSummary;
  persistent: boolean;
  warning?: string;
}

export interface ProjectVersionSaveResult {
  summary: ProjectVersionSummary;
  persistent: boolean;
  pruned: number;
  warning?: string;
}

export type ProjectSummaryFactory = (project: StoredProject) => ProjectSummary;

export function serializeStoredProject(project: StoredProject): string {
  return JSON.stringify(project);
}

export function deserializeStoredProject(value: string): StoredProject {
  const parsed = JSON.parse(value) as Partial<StoredProject>;
  if (
    !parsed ||
    typeof parsed.id !== "string" ||
    typeof parsed.title !== "string" ||
    typeof parsed.updatedAt !== "string" ||
    typeof parsed.templateId !== "string" ||
    !parsed.document ||
    typeof parsed.document !== "object"
  ) {
    throw new Error("Invalid Chenguang project record");
  }
  return parsed as StoredProject;
}

export function cloneStoredProject(project: StoredProject): StoredProject {
  return deserializeStoredProject(serializeStoredProject(project));
}

function cloneVersionCheckpoint(
  checkpoint: ProjectVersionCheckpoint,
): ProjectVersionCheckpoint {
  return JSON.parse(JSON.stringify(checkpoint)) as ProjectVersionCheckpoint;
}

function versionSummary(
  checkpoint: ProjectVersionCheckpoint,
): ProjectVersionSummary {
  return {
    id: checkpoint.id,
    projectId: checkpoint.projectId,
    label: checkpoint.label,
    createdAt: checkpoint.createdAt,
    sourceRevision: checkpoint.sourceRevision,
    templateId: checkpoint.templateId,
    byteSize: checkpoint.byteSize,
    slideCount: checkpoint.document.slides.length,
  };
}

export function defaultProjectSummary(project: StoredProject): ProjectSummary {
  return {
    id: project.id,
    title: project.title,
    updatedAt: project.updatedAt,
    templateId: project.templateId,
    slideCount: project.document.slides.length,
    centralTakeaway: project.document.generation.centralTakeaway,
    qaScore: 0,
  };
}

function compareNewest(a: ProjectSummary, b: ProjectSummary): number {
  return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
}

function isStoredProject(value: unknown): value is StoredProject {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<StoredProject>;
  return Boolean(
    typeof record.id === "string" &&
      typeof record.title === "string" &&
      typeof record.updatedAt === "string" &&
      typeof record.templateId === "string" &&
      record.document &&
      typeof record.document === "object",
  );
}

function isQuotaFailure(error: unknown): boolean {
  const name =
    error && typeof error === "object" && "name" in error
      ? String((error as { name: unknown }).name)
      : "";
  return name === "QuotaExceededError" || name === "NS_ERROR_DOM_QUOTA_REACHED";
}

function storageWarning(error: unknown): string {
  return isQuotaFailure(error)
    ? "设备存储空间不足，项目仅在当前页面会话中保留；请导出 PPTX 或清理浏览器空间。"
    : "此浏览器无法使用设备项目库，项目仅在当前页面会话中保留。";
}

class IndexedDbProjectBackend implements ProjectBackend {
  private databasePromise?: Promise<IDBDatabase>;

  private open(): Promise<IDBDatabase> {
    if (this.databasePromise) return this.databasePromise;
    this.databasePromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(OBJECT_STORE)) {
          database.createObjectStore(OBJECT_STORE, { keyPath: "id" });
        }
        if (!database.objectStoreNames.contains(VERSION_OBJECT_STORE)) {
          const versions = database.createObjectStore(VERSION_OBJECT_STORE, {
            keyPath: "id",
          });
          versions.createIndex("projectId", "projectId", { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () =>
        reject(request.error || new Error("IndexedDB open failed"));
      request.onblocked = () => reject(new Error("IndexedDB upgrade blocked"));
    });
    return this.databasePromise;
  }

  private async request<T>(
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => IDBRequest<T>,
    storeName = OBJECT_STORE,
  ): Promise<T> {
    const database = await this.open();
    return new Promise((resolve, reject) => {
      const transaction = database.transaction(storeName, mode);
      const request = run(transaction.objectStore(storeName));
      let result!: T;
      request.onsuccess = () => {
        result = request.result;
      };
      request.onerror = () =>
        reject(request.error || new Error("IndexedDB request failed"));
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () =>
        reject(transaction.error || new Error("IndexedDB transaction failed"));
      transaction.onabort = () =>
        reject(transaction.error || new Error("IndexedDB transaction aborted"));
    });
  }

  getAll(): Promise<StoredProject[]> {
    return this.request("readonly", (store) => store.getAll());
  }

  get(id: string): Promise<StoredProject | undefined> {
    return this.request("readonly", (store) => store.get(id));
  }

  async put(project: StoredProject): Promise<void> {
    await this.request("readwrite", (store) =>
      store.put(cloneStoredProject(project)),
    );
  }

  async delete(id: string): Promise<void> {
    await this.request("readwrite", (store) => store.delete(id));
  }

  getVersions(projectId: string): Promise<ProjectVersionCheckpoint[]> {
    return this.request(
      "readonly",
      (store) => store.index("projectId").getAll(projectId),
      VERSION_OBJECT_STORE,
    );
  }

  getVersion(id: string): Promise<ProjectVersionCheckpoint | undefined> {
    return this.request(
      "readonly",
      (store) => store.get(id),
      VERSION_OBJECT_STORE,
    );
  }

  async putVersion(version: ProjectVersionCheckpoint): Promise<void> {
    await this.request(
      "readwrite",
      (store) => store.put(cloneVersionCheckpoint(version)),
      VERSION_OBJECT_STORE,
    );
  }

  async deleteVersion(id: string): Promise<void> {
    await this.request(
      "readwrite",
      (store) => store.delete(id),
      VERSION_OBJECT_STORE,
    );
  }
}

export function createProjectStore(
  options: {
    backend?: ProjectBackend | null;
    storage?: LightweightStorage | null;
    summarize?: ProjectSummaryFactory;
  } = {},
) {
  const storage =
    options.storage === undefined
      ? typeof localStorage === "undefined"
        ? null
        : localStorage
      : options.storage;
  const backend =
    options.backend === undefined
      ? typeof indexedDB === "undefined"
        ? null
        : new IndexedDbProjectBackend()
      : options.backend;
  const summarize = options.summarize || defaultProjectSummary;
  const memory = new Map<string, StoredProject>();
  const memoryVersions = new Map<string, ProjectVersionCheckpoint>();
  let summaries: ProjectSummary[] = [];
  let backendAvailable = Boolean(backend);
  let versionBackendAvailable = Boolean(
    backend?.getVersions &&
      backend.getVersion &&
      backend.putVersion &&
      backend.deleteVersion,
  );
  let versionSequence = 0;
  let lastVersionTimestamp = 0;

  const readStorage = (key: string): string | null => {
    try {
      return storage?.getItem(key) || null;
    } catch {
      return null;
    }
  };
  const writeIndex = () => {
    if (!storage) return;
    try {
      storage.setItem(PROJECT_INDEX_KEY, JSON.stringify(summaries));
    } catch {
      // The index is an optimization; full records remain safe in IndexedDB.
    }
  };
  const replaceSummary = (summary: ProjectSummary) => {
    summaries = [summary, ...summaries.filter((item) => item.id !== summary.id)]
      .sort(compareNewest)
      .slice(0, 100);
    writeIndex();
  };

  return {
    async initialize(): Promise<ProjectStoreInitialization> {
      let warning: string | undefined;
      let persistedRecords: StoredProject[] = [];
      if (backend) {
        try {
          persistedRecords = await backend.getAll();
        } catch (error) {
          backendAvailable = false;
          warning = storageWarning(error);
        }
      } else {
        warning = storageWarning(undefined);
      }

      const legacyRaw = readStorage(LEGACY_PROJECTS_KEY);
      let legacy: StoredProject[] = [];
      if (legacyRaw) {
        try {
          const parsed = JSON.parse(legacyRaw) as unknown;
          legacy = Array.isArray(parsed) ? parsed.filter(isStoredProject) : [];
        } catch {
          warning ||= "检测到损坏的旧项目索引，已忽略且未影响新的设备项目库。";
        }
      }

      let migrated = 0;
      let migrationPersistent = backendAvailable;
      let allLegacyCovered = true;
      for (const project of legacy) {
        if (persistedRecords.some((item) => item.id === project.id)) continue;
        const cloned = cloneStoredProject(project);
        if (backend && backendAvailable) {
          try {
            await backend.put(cloned);
            persistedRecords.push(cloned);
            migrated += 1;
            continue;
          } catch (error) {
            backendAvailable = false;
            migrationPersistent = false;
            warning = storageWarning(error);
          }
        }
        memory.set(cloned.id, cloned);
        allLegacyCovered = false;
        migrated += 1;
      }

      summaries = [...persistedRecords, ...memory.values()]
        .map(summarize)
        .sort(compareNewest);
      writeIndex();
      if (legacyRaw && migrationPersistent && allLegacyCovered) {
        try {
          storage?.removeItem(LEGACY_PROJECTS_KEY);
        } catch {
          // Keeping the legacy backup is safer than risking project loss.
        }
      }
      return {
        summaries: [...summaries],
        migrated,
        persistent: backendAvailable,
        warning,
      };
    },

    list(): ProjectSummary[] {
      return [...summaries];
    },

    async get(id: string): Promise<StoredProject | undefined> {
      const transient = memory.get(id);
      if (transient) return cloneStoredProject(transient);
      if (!backend || !backendAvailable) return undefined;
      const project = await backend.get(id);
      return project ? cloneStoredProject(project) : undefined;
    },

    async save(project: StoredProject): Promise<ProjectSaveResult> {
      const cloned = cloneStoredProject(project);
      const summary = summarize(cloned);
      if (backend && backendAvailable) {
        try {
          await backend.put(cloned);
          memory.delete(cloned.id);
          replaceSummary(summary);
          return { summary, persistent: true };
        } catch (error) {
          memory.set(cloned.id, cloned);
          replaceSummary(summary);
          return { summary, persistent: false, warning: storageWarning(error) };
        }
      }
      memory.set(cloned.id, cloned);
      replaceSummary(summary);
      return { summary, persistent: false, warning: storageWarning(undefined) };
    },

    async createVersion(
      project: StoredProject,
      label = "手动保存",
    ): Promise<ProjectVersionSaveResult> {
      const clonedProject = cloneStoredProject(project);
      const timestamp = Math.max(Date.now(), lastVersionTimestamp + 1);
      lastVersionTimestamp = timestamp;
      const createdAt = new Date(timestamp).toISOString();
      const serialized = serializeStoredProject(clonedProject);
      const checkpoint: ProjectVersionCheckpoint = {
        id: `version-${project.id}-${timestamp}-${++versionSequence}`,
        projectId: project.id,
        label: label.trim().slice(0, 80) || "手动保存",
        createdAt,
        sourceRevision: project.updatedAt,
        templateId: project.templateId,
        byteSize: new TextEncoder().encode(serialized).byteLength,
        document: clonedProject.document,
      };
      let persistent = false;
      let warning: string | undefined;
      if (
        backend &&
        backendAvailable &&
        versionBackendAvailable &&
        backend.putVersion &&
        backend.getVersions &&
        backend.deleteVersion
      ) {
        try {
          await backend.putVersion(checkpoint);
          persistent = true;
        } catch (error) {
          versionBackendAvailable = false;
          warning = storageWarning(error);
        }
      } else {
        warning = storageWarning(undefined);
      }
      if (!persistent) memoryVersions.set(checkpoint.id, checkpoint);

      let persisted: ProjectVersionCheckpoint[] = [];
      if (persistent && backend?.getVersions) {
        try {
          persisted = await backend.getVersions(project.id);
        } catch (error) {
          warning ||= storageWarning(error);
        }
      }
      const all = [
        ...persisted,
        ...[...memoryVersions.values()].filter(
          (item) => item.projectId === project.id,
        ),
      ].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      const stale = all.slice(PROJECT_VERSION_LIMIT);
      for (const item of stale) {
        if (memoryVersions.delete(item.id)) continue;
        if (persistent && backend?.deleteVersion) {
          try {
            await backend.deleteVersion(item.id);
          } catch {
            // Capacity cleanup is retried when the next checkpoint is saved.
          }
        }
      }
      return {
        summary: versionSummary(checkpoint),
        persistent,
        pruned: stale.length,
        warning,
      };
    },

    async listVersions(projectId: string): Promise<ProjectVersionSummary[]> {
      let persisted: ProjectVersionCheckpoint[] = [];
      if (
        backend &&
        backendAvailable &&
        versionBackendAvailable &&
        backend.getVersions
      ) {
        try {
          persisted = await backend.getVersions(projectId);
        } catch {
          versionBackendAvailable = false;
        }
      }
      const combined = [
        ...persisted,
        ...[...memoryVersions.values()].filter(
          (item) => item.projectId === projectId,
        ),
      ];
      return [...new Map(combined.map((item) => [item.id, item])).values()]
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
        .slice(0, PROJECT_VERSION_LIMIT)
        .map(versionSummary);
    },

    async getVersion(
      id: string,
    ): Promise<ProjectVersionCheckpoint | undefined> {
      const transient = memoryVersions.get(id);
      if (transient) return cloneVersionCheckpoint(transient);
      if (
        !backend ||
        !backendAvailable ||
        !versionBackendAvailable ||
        !backend.getVersion
      )
        return undefined;
      try {
        const checkpoint = await backend.getVersion(id);
        return checkpoint ? cloneVersionCheckpoint(checkpoint) : undefined;
      } catch {
        versionBackendAvailable = false;
        return undefined;
      }
    },

    async delete(
      id: string,
    ): Promise<{ deleted: boolean; persistent: boolean; warning?: string }> {
      if (!backend || !backendAvailable) {
        memory.delete(id);
        for (const [versionId, version] of memoryVersions) {
          if (version.projectId === id) memoryVersions.delete(versionId);
        }
        summaries = summaries.filter((item) => item.id !== id);
        writeIndex();
        return {
          deleted: true,
          persistent: false,
          warning: storageWarning(undefined),
        };
      }
      try {
        await backend.delete(id);
        if (
          versionBackendAvailable &&
          backend.getVersions &&
          backend.deleteVersion
        ) {
          try {
            const versions = await backend.getVersions(id);
            await Promise.all(
              versions.map((item) => backend.deleteVersion!(item.id)),
            );
          } catch {
            // Orphaned checkpoints are hidden without their project and may be
            // cleaned by a later storage-maintenance pass.
          }
        }
        for (const [versionId, version] of memoryVersions) {
          if (version.projectId === id) memoryVersions.delete(versionId);
        }
        memory.delete(id);
        summaries = summaries.filter((item) => item.id !== id);
        writeIndex();
        return { deleted: true, persistent: true };
      } catch (error) {
        // Keep the visible summary when durable deletion fails. Removing it
        // optimistically makes the project appear deleted until it reappears
        // on the next launch, which is both misleading and hard to recover.
        return {
          deleted: false,
          persistent: false,
          warning: storageWarning(error),
        };
      }
    },
  };
}

export type ProjectStore = ReturnType<typeof createProjectStore>;
