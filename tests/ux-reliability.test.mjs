import assert from "node:assert/strict";
import test from "node:test";

import {
  CLEAN_SAVE_STATE,
  commitHexDraft,
  createRestoredWorkingCopy,
  dirtySaveState,
  failedSaveState,
  hasUnsavedDocumentChanges,
  LatestRequestGate,
  sanitizeHexDraft,
  savedSaveState,
  savingSaveState,
} from "../lib/ux-reliability";

test("restoring a checkpoint creates an autosave-safe project fork", () => {
  const source = {
    id: "project-current",
    title: "Quarterly review",
    createdAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-08-02T00:00:00.000Z",
    slides: [],
  };
  const restored = createRestoredWorkingCopy(source, {
    now: "2026-08-13T07:00:00.000Z",
    nonce: "restore-123",
  });
  assert.notEqual(restored.id, source.id);
  assert.match(restored.id, /restored-restore-123$/);
  assert.equal(restored.title, "Quarterly review（恢复副本）");
  assert.equal(restored.createdAt, "2026-08-13T07:00:00.000Z");
  assert.equal(source.title, "Quarterly review");
});

test("latest request gate rejects cancelled and superseded generation results", () => {
  const gate = new LatestRequestGate();
  const first = gate.begin();
  assert.equal(gate.isCurrent(first), true);

  const second = gate.begin();
  assert.equal(gate.isCurrent(first), false);
  assert.equal(gate.isCurrent(second), true);

  gate.cancel();
  assert.equal(gate.isCurrent(second), false);
});

test("save state distinguishes dirty, in-flight, durable and failed saves", () => {
  const dirty = dirtySaveState("revision-1", CLEAN_SAVE_STATE);
  assert.equal(hasUnsavedDocumentChanges(dirty), true);

  const saving = savingSaveState("revision-1", dirty);
  assert.equal(saving.phase, "saving");
  assert.equal(hasUnsavedDocumentChanges(saving), true);

  const saved = savedSaveState(
    "revision-1",
    true,
    "2026-08-13T01:02:03.000Z",
  );
  assert.equal(saved.phase, "saved");
  assert.equal(saved.persistent, true);
  assert.equal(hasUnsavedDocumentChanges(saved), false);

  const failed = failedSaveState("revision-2", "disk full", saved);
  assert.equal(failed.phase, "error");
  assert.equal(failed.lastSavedAt, saved.lastSavedAt);
  assert.equal(hasUnsavedDocumentChanges(failed), true);

  const sessionOnly = savedSaveState(
    "revision-2",
    false,
    "2026-08-13T01:03:00.000Z",
    "session only",
  );
  assert.equal(sessionOnly.phase, "error");
  assert.equal(sessionOnly.persistent, false);
  assert.equal(hasUnsavedDocumentChanges(sessionOnly), true);
});

test("hex drafts remain editable and commit only complete three or six digit values", () => {
  assert.equal(sanitizeHexDraft("#1g2b34567"), "12B345");
  assert.deepEqual(commitHexDraft("abc", "123456"), {
    value: "AABBCC",
    valid: true,
  });
  assert.deepEqual(commitHexDraft("12abEF", "123456"), {
    value: "12ABEF",
    valid: true,
  });
  assert.deepEqual(commitHexDraft("12", "fedcba"), {
    value: "FEDCBA",
    valid: false,
  });
});
