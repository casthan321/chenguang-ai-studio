import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";
import pngToIco from "png-to-ico";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.join(root, "public", "favicon.svg");
const outputDir = path.join(root, "electron", "assets");
const svg = await readFile(source, "utf8");

await mkdir(outputDir, { recursive: true });

const sizes = [16, 24, 32, 48, 64, 128, 256];
const pngFiles = [];
for (const size of sizes) {
  const png = new Resvg(svg, {
    fitTo: { mode: "width", value: size },
    background: "rgba(0, 0, 0, 0)",
  }).render().asPng();
  const destination = path.join(outputDir, `icon-${size}.png`);
  await writeFile(destination, png);
  pngFiles.push(destination);
  if (size === 256) await writeFile(path.join(outputDir, "icon.png"), png);
}

const ico = await pngToIco(pngFiles);
await writeFile(path.join(outputDir, "icon.ico"), ico);
process.stdout.write("Desktop icons generated: electron/assets/icon.ico\n");
