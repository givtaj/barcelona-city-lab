import { cpSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
mkdirSync(resolve(root, 'public/cesium'), { recursive: true });
for (const directory of ['Workers', 'Assets', 'ThirdParty', 'Widgets']) {
  cpSync(
    resolve(root, 'node_modules/cesium/Build/Cesium', directory),
    resolve(root, 'public/cesium', directory),
    { recursive: true },
  );
}
for (const file of ['LICENSE.md', 'ThirdParty.json', 'ThirdParty.extra.json']) {
  cpSync(
    resolve(root, 'node_modules/cesium', file),
    resolve(root, 'public/cesium', file),
  );
}
cpSync(
  resolve(root, 'node_modules/lucide-react/LICENSE'),
  resolve(root, 'public/cesium/lucide-LICENSE.txt'),
);
