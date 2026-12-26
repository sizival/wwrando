import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const uiDirectory = resolve(scriptDirectory, '..');
const randomizerAssets = resolve(uiDirectory, '..', '..', 'assets');
const webBuild = resolve(uiDirectory, '..', 'build');
const stagingDirectory = resolve(uiDirectory, '.angular', 'staged-assets');

const copyFileIfPresent = (source, destination) => {
  if (existsSync(source)) {
    cpSync(source, destination);
  }
};

rmSync(stagingDirectory, { recursive: true, force: true });

const modelPreviewDirectory = resolve(stagingDirectory, 'model-preview', 'link');
mkdirSync(modelPreviewDirectory, { recursive: true });
copyFileIfPresent(
  resolve(randomizerAssets, 'link_metadata.txt'),
  resolve(modelPreviewDirectory, 'link_metadata.txt'),
);

const previewSource = resolve(randomizerAssets, 'link_preview');
if (existsSync(previewSource)) {
  cpSync(resolve(randomizerAssets, 'link_preview'), resolve(modelPreviewDirectory, 'preview'), {
    recursive: true,
  });
}

const devAssetsDirectory = resolve(stagingDirectory, 'dev');
mkdirSync(devAssetsDirectory, { recursive: true });
for (const filename of ['settings_list.json', 'presets_default.json']) {
  copyFileIfPresent(resolve(webBuild, filename), resolve(devAssetsDirectory, filename));
}
