import JSZip from 'jszip';

import { PlayerModelPreviewService } from './player-model-preview.service';

describe('PlayerModelPreviewService', () => {
  let service: PlayerModelPreviewService;
  let originalWebVersion: unknown;
  let originalElectronAvailable: unknown;

  beforeEach(() => {
    originalWebVersion = (window as any).pythonSourceVersion;
    originalElectronAvailable = (window as any).electronAvailable;
    service = new PlayerModelPreviewService();
  });

  afterEach(() => {
    (window as any).pythonSourceVersion = originalWebVersion;
    (window as any).electronAvailable = originalElectronAvailable;
  });

  for (const { name, baseUrl, electron } of [
    { name: 'stable website', baseUrl: 'https://wwrandomizer.com/angular/master/2.0.0/app/', electron: false },
    { name: 'development branch', baseUrl: 'https://wwrandomizer.com/angular/dev_test/2.0_test/app/', electron: false },
    { name: 'ng serve', baseUrl: 'http://localhost:4200/', electron: false },
    { name: 'Electron', baseUrl: 'file:///C:/WWR/app/index.html', electron: true },
  ]) {
    it(`loads bundled metadata, previews, and masks relative to the ${name} base URL`, async () => {
      // The host page's base URL is authoritative, even if the Python version differs.
      (window as any).pythonSourceVersion = '2.0 other';
      (window as any).electronAvailable = electron;
      spyOnProperty(document, 'baseURI', 'get').and.returnValue(baseUrl);
      const fetchSpy = spyOn(window, 'fetch').and.resolveTo(new Response([
        'hero_custom_colors:',
        '  Hair: 0xAABBCC',
        'casual_custom_colors: {}',
      ].join('\n'), { status: 200 }));
      const assetRoot = baseUrl.replace(/index\.html$/, '') + 'assets/model-preview/link/';

      const model = await service.loadBundledLink();

      expect(fetchSpy).toHaveBeenCalledOnceWith(assetRoot + 'link_metadata.txt');

      fetchSpy.and.callFake(async () => new Response(new Blob(), { status: 200 }));
      await model.variants.hero.preview!.load();
      await model.variants.casual.preview!.load();
      await model.variants.hero.masks.Hair.load();

      expect(fetchSpy.calls.allArgs()).toEqual([
        [assetRoot + 'link_metadata.txt'],
        [assetRoot + 'preview/preview_hero.png'],
        [assetRoot + 'preview/preview_casual.png'],
        [assetRoot + 'preview/preview_hero_Hair.png'],
      ]);
    });
  }

  it('reports an asset routing error instead of exposing a YAML parser error for HTML', async () => {
    spyOn(window, 'fetch').and.resolveTo(new Response('<!doctype html><html></html>', { status: 200 }));

    await expectAsync(service.loadBundledLink()).toBeRejectedWithError(/server returned the application page/);
  });

  it('accepts the legacy color format when the metadata uses it consistently', async () => {
    const file = await customModelFile([
      'hero_custom_colors:',
      '  Hair: AABBCC',
      'casual_custom_colors: {}',
    ].join('\n'));

    const model = await service.loadCustomModel(file);

    expect(model.variants.hero.colors.Hair).toEqual([0xAA, 0xBB, 0xCC]);
  });

  it('rejects mixed legacy and current color formats like the Python loader', async () => {
    const file = await customModelFile([
      'hero_custom_colors:',
      '  Hair: AABBCC',
      'casual_custom_colors:',
      '  Hair: 0x112233',
    ].join('\n'));

    await expectAsync(service.loadCustomModel(file)).toBeRejectedWithError(/Invalid base color for Hair/);
  });
});

async function customModelFile(metadata: string): Promise<File> {
  const zip = new JSZip();
  zip.file('TestModel/Link.arc', new Uint8Array([0]));
  zip.file('TestModel/metadata.txt', metadata);
  const blob = await zip.generateAsync({ type: 'blob' });
  return new File([blob], 'TestModel.zip', { type: 'application/zip' });
}
