import type { StudioDocument } from "./studio-types";

export type DocumentSavePhase =
  | "clean"
  | "dirty"
  | "saving"
  | "saved"
  | "error";

export interface DocumentSaveState {
  phase: DocumentSavePhase;
  revision?: string;
  lastSavedAt?: string;
  persistent?: boolean;
  message?: string;
}

export const CLEAN_SAVE_STATE: DocumentSaveState = { phase: "clean" };

export function dirtySaveState(
  revision: string,
  previous: DocumentSaveState = CLEAN_SAVE_STATE,
): DocumentSaveState {
  return {
    phase: "dirty",
    revision,
    lastSavedAt: previous.lastSavedAt,
    persistent: previous.persistent,
  };
}

export function savingSaveState(
  revision: string,
  previous: DocumentSaveState,
): DocumentSaveState {
  return {
    phase: "saving",
    revision,
    lastSavedAt: previous.lastSavedAt,
    persistent: previous.persistent,
  };
}

export function savedSaveState(
  revision: string,
  persistent: boolean,
  savedAt = new Date().toISOString(),
  message?: string,
): DocumentSaveState {
  return {
    phase: persistent ? "saved" : "error",
    revision,
    lastSavedAt: persistent ? savedAt : undefined,
    persistent,
    message,
  };
}

export function failedSaveState(
  revision: string,
  message: string,
  previous: DocumentSaveState,
): DocumentSaveState {
  return {
    phase: "error",
    revision,
    lastSavedAt: previous.lastSavedAt,
    persistent: false,
    message,
  };
}

export function hasUnsavedDocumentChanges(
  state: DocumentSaveState,
): boolean {
  return (
    state.phase === "dirty" ||
    state.phase === "saving" ||
    state.phase === "error"
  );
}

/**
 * Restoring history must create a fork. Reusing the source document id lets
 * the normal autosave loop overwrite the current project before the user has
 * reviewed the old checkpoint.
 */
export function createRestoredWorkingCopy(
  source: StudioDocument,
  options: { now?: string; nonce: string },
): StudioDocument {
  const now = options.now ?? new Date().toISOString();
  const nonce = options.nonce.replace(/[^a-z0-9-]/gi, "").slice(0, 36);
  const stem = source.id.slice(0, 120);
  return {
    ...source,
    id: `${stem}-restored-${nonce || Date.now().toString(36)}`,
    title: source.title.endsWith("（恢复副本）")
      ? source.title
      : `${source.title}（恢复副本）`,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Monotonic request epoch. A response may update UI only while its epoch is
 * still current. Calling cancel invalidates every outstanding response.
 */
export class LatestRequestGate {
  private epoch = 0;

  begin(): number {
    this.epoch += 1;
    return this.epoch;
  }

  cancel(): void {
    this.epoch += 1;
  }

  isCurrent(epoch: number): boolean {
    return epoch === this.epoch;
  }
}

/** Allows a colour field to keep valid intermediate typing state. */
export function sanitizeHexDraft(value: string): string {
  return value
    .replace(/^#/, "")
    .replace(/[^0-9a-f]/gi, "")
    .slice(0, 6)
    .toUpperCase();
}

export function commitHexDraft(
  draft: string,
  fallback: string,
): { value: string; valid: boolean } {
  const sanitized = sanitizeHexDraft(draft);
  if (sanitized.length === 6) return { value: sanitized, valid: true };
  if (sanitized.length === 3) {
    return {
      value: sanitized
        .split("")
        .map((character) => `${character}${character}`)
        .join(""),
      valid: true,
    };
  }
  const normalizedFallback = sanitizeHexDraft(fallback);
  return {
    value: normalizedFallback.length === 6 ? normalizedFallback : "000000",
    valid: false,
  };
}
