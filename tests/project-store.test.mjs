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

  const deletion = await store.delete("first");
  assert.equal(deletion.persistent, true);
  assert.equal(await store.get("first"), undefined);
  assert.deepEqual(
    store.list().map((item) => item.id),
    ["second"],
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
