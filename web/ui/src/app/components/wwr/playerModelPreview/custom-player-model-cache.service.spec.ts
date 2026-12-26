import { TestBed } from '@angular/core/testing';

import { CustomPlayerModelCacheService } from './custom-player-model-cache.service';

describe('CustomPlayerModelCacheService', () => {
  let service: CustomPlayerModelCacheService;
  let cacheKey: string;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(CustomPlayerModelCacheService);
    cacheKey = `custom-model-spec-${Date.now()}-${Math.random()}`;
  });

  afterEach(async () => {
    await service.remove(cacheKey);
  });

  it('round-trips the model data and file information', async () => {
    const original = new File(
      [new Uint8Array([1, 2, 3, 4])],
      'test-model.zip',
      { type: 'application/zip', lastModified: 123456789 },
    );

    await service.save(cacheKey, original);
    const restored = await service.load(cacheKey);

    expect(restored).not.toBeNull();
    expect(restored.name).toBe(original.name);
    expect(restored.type).toBe(original.type);
    expect(restored.lastModified).toBe(original.lastModified);
    expect(Array.from(new Uint8Array(await restored.arrayBuffer()))).toEqual([1, 2, 3, 4]);
  });

  it('removes a cached model', async () => {
    await service.save(cacheKey, new File([new Uint8Array([1])], 'test-model.zip'));

    await service.remove(cacheKey);

    expect(await service.load(cacheKey)).toBeNull();
  });
});
