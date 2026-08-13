export const BUILT_IN_ARTIFACT_KINDS = ["presentation", "workbook"] as const;

export type BuiltInArtifactKind = (typeof BUILT_IN_ARTIFACT_KINDS)[number];
export type ArtifactKind = BuiltInArtifactKind | (string & Record<never, never>);
export type MaybePromise<T> = T | Promise<T>;

/** Zod schemas and other validators with a parse method satisfy this contract. */
export interface ArtifactValidator<T> {
  parse(value: unknown): T;
}

export interface ArtifactProgress {
  stage: "validate" | "generate" | "export";
  progress?: number;
  message?: string;
}

export interface ArtifactContext {
  signal?: AbortSignal;
  onProgress?: (progress: ArtifactProgress) => void;
}

export type ArtifactBytes = Blob | ArrayBuffer | Uint8Array;

export interface ArtifactExport {
  fileName: string;
  mediaType: string;
  bytes: ArtifactBytes;
  metadata?: Readonly<Record<string, string | number | boolean>>;
}

export interface ArtifactGenerator<
  TRequest,
  TArtifact,
  TExportOptions = undefined,
> {
  kind: ArtifactKind;
  request: ArtifactValidator<TRequest>;
  artifact: ArtifactValidator<TArtifact>;
  exportOptions?: ArtifactValidator<TExportOptions>;
  generate(input: TRequest, context: ArtifactContext): MaybePromise<unknown>;
  export(
    artifact: TArtifact,
    options: TExportOptions,
    context: ArtifactContext,
  ): MaybePromise<ArtifactExport>;
}

export class ArtifactRegistryError extends Error {
  constructor(
    readonly code:
      | "INVALID_KIND"
      | "DUPLICATE_GENERATOR"
      | "GENERATOR_NOT_FOUND"
      | "INVALID_EXPORT",
    message: string,
  ) {
    super(message);
    this.name = "ArtifactRegistryError";
  }
}

function normalizeKind(kind: string): string {
  const normalized = kind.trim().toLowerCase();
  if (!/^[a-z][a-z0-9-]{1,63}$/.test(normalized)) {
    throw new ArtifactRegistryError(
      "INVALID_KIND",
      "Artifact kinds must be 2-64 lowercase letters, numbers, or hyphens.",
    );
  }
  return normalized;
}

function validateExport(result: ArtifactExport): ArtifactExport {
  if (
    !result ||
    typeof result.fileName !== "string" ||
    !result.fileName.trim() ||
    /[\\/\0]/.test(result.fileName) ||
    typeof result.mediaType !== "string" ||
    !/^[\w.+-]+\/[\w.+-]+$/.test(result.mediaType) ||
    !(
      result.bytes instanceof Blob ||
      result.bytes instanceof ArrayBuffer ||
      result.bytes instanceof Uint8Array
    )
  ) {
    throw new ArtifactRegistryError("INVALID_EXPORT", "The artifact exporter returned invalid data.");
  }
  return { ...result, fileName: result.fileName.trim(), mediaType: result.mediaType.trim() };
}

export class ArtifactRegistry {
  private readonly generators = new Map<string, ArtifactGenerator<unknown, unknown, unknown>>();

  register<TRequest, TArtifact, TExportOptions = undefined>(
    generator: ArtifactGenerator<TRequest, TArtifact, TExportOptions>,
    options: { replace?: boolean } = {},
  ): this {
    const kind = normalizeKind(generator.kind);
    if (this.generators.has(kind) && options.replace !== true) {
      throw new ArtifactRegistryError(
        "DUPLICATE_GENERATOR",
        `An artifact generator is already registered for ${kind}.`,
      );
    }
    this.generators.set(
      kind,
      generator as ArtifactGenerator<unknown, unknown, unknown>,
    );
    return this;
  }

  has(kind: ArtifactKind): boolean {
    return this.generators.has(normalizeKind(kind));
  }

  kinds(): string[] {
    return [...this.generators.keys()].sort();
  }

  private get(kind: ArtifactKind): ArtifactGenerator<unknown, unknown, unknown> {
    const normalized = normalizeKind(kind);
    const generator = this.generators.get(normalized);
    if (!generator) {
      throw new ArtifactRegistryError(
        "GENERATOR_NOT_FOUND",
        `No artifact generator is registered for ${normalized}.`,
      );
    }
    return generator;
  }

  async generate<TArtifact = unknown>(
    kind: ArtifactKind,
    input: unknown,
    context: ArtifactContext = {},
  ): Promise<TArtifact> {
    const generator = this.get(kind);
    context.onProgress?.({ stage: "validate" });
    const request = generator.request.parse(input);
    context.onProgress?.({ stage: "generate" });
    const artifact = await generator.generate(request, context);
    return generator.artifact.parse(artifact) as TArtifact;
  }

  async export(
    kind: ArtifactKind,
    artifact: unknown,
    options?: unknown,
    context: ArtifactContext = {},
  ): Promise<ArtifactExport> {
    const generator = this.get(kind);
    context.onProgress?.({ stage: "validate" });
    const parsedArtifact = generator.artifact.parse(artifact);
    const parsedOptions = generator.exportOptions
      ? generator.exportOptions.parse(options)
      : options;
    context.onProgress?.({ stage: "export" });
    return validateExport(await generator.export(parsedArtifact, parsedOptions, context));
  }
}

export function createArtifactRegistry(
  generators: ReadonlyArray<ArtifactGenerator<unknown, unknown, unknown>> = [],
): ArtifactRegistry {
  const registry = new ArtifactRegistry();
  for (const generator of generators) registry.register(generator);
  return registry;
}

/**
 * Registry with the product's production-ready second artifact enabled.
 * Presentation registration remains owned by the presentation adapter so this
 * factory never advertises a generator that cannot export its native format.
 */
export async function createBuiltInArtifactRegistry(): Promise<ArtifactRegistry> {
  const { workbookArtifactGenerator } = await import("@/lib/workbook-artifact");
  const registry = new ArtifactRegistry();
  registry.register(workbookArtifactGenerator);
  return registry;
}
