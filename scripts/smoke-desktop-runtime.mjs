import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { startProdServer } = await import(
  new URL("../node_modules/vinext/dist/server/prod-server.js", import.meta.url).href
);
const running = await startProdServer({
  host: "127.0.0.1",
  port: 0,
  outDir: path.join(root, "dist"),
  silent: true,
});

try {
  const origin = `http://127.0.0.1:${running.port}`;
  const pageResponse = await fetch(origin, { signal: AbortSignal.timeout(15_000) });
  const page = await pageResponse.text();
  assert.equal(pageResponse.status, 200);
  assert.match(pageResponse.headers.get("content-type") ?? "", /text\/html/u);
  assert.match(page, /<html|<!DOCTYPE html/iu);

  const apiResponse = await fetch(`${origin}/api/providers/test`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({}),
    signal: AbortSignal.timeout(15_000),
  });
  assert.notEqual(apiResponse.status, 404, "desktop bundle must include API routes");

  process.stdout.write(
    `${JSON.stringify({
      apiRouteStatus: apiResponse.status,
      htmlBytes: Buffer.byteLength(page),
      origin: "http://127.0.0.1:<random>",
      pageStatus: pageResponse.status,
    })}\n`,
  );
} finally {
  running.server.closeAllConnections?.();
  await new Promise((resolve) => running.server.close(resolve));
}
