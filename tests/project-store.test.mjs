import assert from "node:assert/strict";
import test from "node:test";

import {
  cloneStoredProject,
  createProjectStore,
  deserializeStoredProject,
  LEGACY_PROJECTS_KEY,
  PROJECT_INDEX_KEY,
  serializeStoredProject,
} from "../lib/project-store";
import { createStudioDocument } from "../lib/studio-core";
import { BUILT_IN_TEMPLATES } from "../lib/templates";

class MemoryStorage {
  values = new Map();
  getItem(key) {
    return this.values.get(key) ?? null;
  }
  setItem(key, value) {
    this.values.set(key, String(value));
  }
  removeItem(key) {
    this.values.delete(key);
  }
}

class MemoryBackend {
  values = new Map();
  async getAll() {
    return [...this.values.values()].map(cloneStoredProject);
  }
  async get(id) {
    const value = this.values.get(id);
    return value ? cloneStoredProject(value) : undefined;
  }
  async put(project) {
    this.values.set(project.id, cloneStoredProject(project));
  }
  async delete(id) {
    this.values.delete(id);
  }
  versions = new Map();
  async getVersions(projectId) {
    return [...this.versions.values()]
      .filter((item) => item.projectId === projectId)
      .map((item) => structuredClone(item));
  }
  async getVersion(id) {
    const value = this.versions.get(id);
    return value ? structuredClone(value) : undefined;
  }
  async putVersion(version) {
    this.versions.set(version.id, structuredClone(version));
  }
  async deleteVersion(id) {
    this.versions.delete(id);
  }
}

function fixture(id = "project-1") {
  const template = BUILT_IN_TEMPLATES[0];
  assert.ok(template);
  const document = createStudioDocument(
    {
      title: "Persistent presentation",
      subtitle: "Every object and asset remains available",
      language: "zh-CN",
      slides: [
        {
          id: "cover",
          type: "cover",
          title: "Persistent presentation",
          subtitle: "Every object and asset remains available",
        },
      ],
    },
    template,
  );
  document.id = id;
  document.assets.push({
    id: "asset-1",
    kind: "image",
    name: "Embedded image",
    source: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB",
    mediaType: "image/png",
    width: 1,
    height: 1,
    tags: ["embedded"],
  });
  return {
    id,
    title: document.title,
    updatedAt: document.updatedAt,
    templateId: template.id,
    document,
  };
}

test("project serialization is JSON-safe and preserves complete embedded assets", () => {
  const project = fixture();
  const serialized = serializeStoredProject(project);
  const restored = deserializeStoredProject(serialized);
  assert.deepEqual(restored, JSON.parse(JSON.stringify(project)));
  assert.match(restored.document.assets[0].source, /^data:image\/png;base64,/);

  const cloned = cloneStoredProject(project);
  cloned.document.assets[0].name = "Changed clone";
  assert.equal(project.document.assets[0].name, "Embedded image");
  assert.throws(() => deserializeStoredProject('{"title":"missing id"}'));
});

test("legacy localStorage projects migrate into the backend and leave only a lightweight index", async () => {
  const storage = new MemoryStorage();
  const backend = new MemoryBackend();
  const project = fixture("legacy-project");
  storage.setItem(LEGACY_PROJECTS_KEY, JSON.stringify([project]));
  const store = createProjectStore({ backend, storage });

  const initialized = await store.initialize();
  assert.equal(initialized.migrated, 1);
  assert.equal(initialized.persistent, true);
  assert.equal(storage.getItem(LEGACY_PROJECTS_KEY), null);
  assert.deepEqual(
    (await store.get(project.id)).document.assets,
    project.document.assets,
  );

  const index = JSON.parse(storage.getItem(PROJECT_INDEX_KEY));
  assert.equal(index.length, 1);
  assert.equal(index[0].id, project.id);
  assert.equal("document" in index[0], false);
  assert.equal(
    storage.getItem(PROJECT_INDEX_KEY).includes("data:image"),
    false,
  );
});

test("save, list, open and delete use the complete backend record", async () => {
  const storage = new MemoryStorage();
  const backend = new MemoryBackend();
  const store = createProjectStore({ backend, storage });
  await store.initialize();
  const first = fixture("first");
  const second = fixture("second");
  second.updatedAt = new Date(
    Date.parse(first.updatedAt) + 1_000,
  ).toISOString();

  assert.equal((await store.save(first)).persistent, true);
  assert.equal((await store.save(second)).persistent, true);
  assert.deepEqual(
    store.list().map((item) => item.id),
    ["second", "first"],
  );
  assert.equal(
    (await store.get("first")).document.assets[0].name,
    "Embedded image",
  );
  await store.createVersion(first, "删除前版本");

  const deletion = await store.delete("first");
  assert.equal(deletion.deleted, true);
  assert.equal(deletion.persistent, true);
  assert.equal(await store.get("first"), undefined);
  assert.deepEqual(
    store.list().map((item) => item.id),
    ["second"],
  );
  assert.equal((await store.listVersions("first")).length, 0);
});

test("failed durable deletion remains visible instead of reappearing after restart", async () => {
  const storage = new MemoryStorage();
  const backend = new MemoryBackend();
  const store = createProjectStore({ backend, storage });
  await store.initialize();
  const project = fixture("undeletable");
  await store.save(project);
  backend.delete = async () => {
    throw new Error("transaction blocked");
  };

  const deletion = await store.delete(project.id);
  assert.equal(deletion.deleted, false);
  assert.equal(deletion.persistent, false);
  assert.match(deletion.warning, /当前页面会话/);
  assert.equal(store.list().some((item) => item.id === project.id), true);
  assert.equal((await store.get(project.id)).id, project.id);
});

test("manual checkpoints are durable, restorable and capped at twenty per project", async () => {
  const storage = new MemoryStorage();
  const backend = new MemoryBackend();
  const store = createProjectStore({ backend, storage });
  await store.initialize();
  const project = fixture("versioned");
  await store.save(project);

  for (let index = 0; index < 22; index += 1) {
    project.document.title = `Version ${index + 1}`;
    project.title = project.document.title;
    project.updatedAt = new Date(
      Date.parse(project.updatedAt) + 1_000,
    ).toISOString();
    project.document.updatedAt = project.updatedAt;
    const result = await store.createVersion(project, `检查点 ${index + 1}`);
    assert.equal(result.persistent, true);
  }

  const versions = await store.listVersions(project.id);
  assert.equal(versions.length, 20);
  assert.equal(versions[0].label, "检查点 22");
  assert.equal(versions.at(-1).label, "检查点 3");
  assert.ok(versions[0].byteSize > 0);

  const restored = await store.getVersion(versions[5].id);
  assert.equal(restored.label, "检查点 17");
  assert.equal(restored.document.title, "Version 17");
  restored.document.title = "Changed clone";
  assert.equal(
    (await store.getVersion(versions[5].id)).document.title,
    "Version 17",
  );
});

test("missing IndexedDB safely falls back to current-session memory and retains the legacy safety copy", async () => {
  const storage = new MemoryStorage();
  const project = fixture("fallback-legacy");
  storage.setItem(LEGACY_PROJECTS_KEY, JSON.stringify([project]));
  const store = createProjectStore({ backend: null, storage });

  const initialized = await store.initialize();
  assert.equal(initialized.persistent, false);
  assert.match(initialized.warning, /当前页面会话/);
  assert.ok(
    storage.getItem(LEGACY_PROJECTS_KEY),
    "legacy data must not be deleted without durable storage",
  );
  assert.equal((await store.get(project.id)).id, project.id);
});

test("quota failures return a clear warning and preserve the unsaved project in session memory", async () => {
  const storage = new MemoryStorage();
  const backend = new MemoryBackend();
  backend.put = async () => {
    const error = new Error("full");
    error.name = "QuotaExceededError";
    throw error;
  };
  const store = createProjectStore({ backend, storage });
  await store.initialize();
  const project = fixture("quota-project");

  const result = await store.save(project);
  assert.equal(result.persistent, false);
  assert.match(result.warning, /存储空间不足/);
  assert.deepEqual(
    (await store.get(project.id)).document.assets,
    project.document.assets,
  );
  assert.equal(
    storage.getItem(PROJECT_INDEX_KEY).includes("data:image"),
    false,
  );
});
