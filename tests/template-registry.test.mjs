import assert from "node:assert/strict";
import { access } from "node:fs/promises";
import test from "node:test";

test("public template registry ships schema, catalog and validator", async () => {
  await Promise.all([
    access(new URL("../catalog/index.json", import.meta.url)),
    access(new URL("../schemas/template.schema.json", import.meta.url)),
    access(new URL("../scripts/validate-templates.mjs", import.meta.url)),
    access(new URL("../.github/workflows/validate-templates.yml", import.meta.url)),
  ]);
  assert.ok(true);
});
