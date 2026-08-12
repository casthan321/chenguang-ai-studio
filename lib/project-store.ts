import type { StudioDocument } from "./studio-types";

export const PROJECT_INDEX_KEY = "chenguang-studio-project-index-v1";
export const LEGACY_PROJECTS_KEY = "chenguang-studio-projects";

const DATABASE_NAME = "chenguang-studio";
const DATABASE_VERSION = 1;
const OBJECT_STORE = "projects";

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

export interface ProjectBackend {
  getAll(): Promise<StoredProject[]>;
  get(id: string): Promise<StoredProject | undefined>;
  put(project: StoredProject): Promise<void>;
  delete(id: string): Promise<void>;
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
  ): Promise<T> {
    const database = await this.open();
    return new Promise((resolve, reject) => {
      const transaction = database.transaction(OBJECT_STORE, mode);
      const request = run(transaction.objectStore(OBJECT_STORE));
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
  let summaries: ProjectSummary[] = [];
  let backendAvailable = Boolean(backend);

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

    async delete(
      id: string,
    ): Promise<{ persistent: boolean; warning?: string }> {
      memory.delete(id);
      summaries = summaries.filter((item) => item.id !== id);
      writeIndex();
      if (!backend || !backendAvailable) {
        return { persistent: false, warning: storageWarning(undefined) };
      }
      try {
        await backend.delete(id);
        return { persistent: true };
      } catch (error) {
        return { persistent: false, warning: storageWarning(error) };
      }
    },
  };
}

export type ProjectStore = ReturnType<typeof createProjectStore>;
