import { writeFile } from "node:fs/promises";

import { createPublicTemplateManifest } from "../lib/template-manifest";
import { BUILT_IN_TEMPLATES } from "../lib/templates";

const template = BUILT_IN_TEMPLATES[0];
if (!template) throw new Error("缺少内置模板。");

const manifest = createPublicTemplateManifest(template);
await writeFile(".tmp-template-manifest.json", JSON.stringify(manifest, null, 2));
console.log(`模板下载包已生成：${manifest.id}@${manifest.version}`);
