import { Injectable } from '@angular/core';
import { Subject } from 'rxjs';

export const CUSTOM_MODEL_DATABASE_NAME = 'WWRando';
export const CUSTOM_MODEL_DATABASE_VERSION = 1;
export const CUSTOM_MODEL_STORE_NAME = 'custom-models';

interface CachedCustomModelRecord {
  blob: Blob;
  name: string;
  type: string;
  lastModified: number;
}

@Injectable({ providedIn: 'root' })
export class CustomPlayerModelCacheService {
  readonly changes = new Subject<{ key: string; file: File | null }>();

  private databasePromise: Promise<IDBDatabase> | null = null;

  async load(cacheKey: string): Promise<File | null> {
    const key = this.requireCacheKey(cacheKey);
    const database = await this.openDatabase();
    const record = await this.readRecord(database, key);
    if (record === undefined)
      return null;
    if (!this.isCachedModelRecord(record))
      throw new Error('The cached custom player model has an unsupported format.');

    return new File([record.blob], record.name, {
      type: record.type,
      lastModified: record.lastModified,
    });
  }

  async save(cacheKey: string, source: File): Promise<void> {
    const key = this.requireCacheKey(cacheKey);
    if (!(source instanceof File))
      throw new Error('The custom player model must be a browser File.');

    const record: CachedCustomModelRecord = {
      blob: source.slice(0, source.size, source.type),
      name: source.name,
      type: source.type,
      lastModified: source.lastModified,
    };

    const database = await this.openDatabase();
    await this.writeRecord(database, key, record);
    this.changes.next({ key, file: source });
  }

  async remove(cacheKey: string): Promise<void> {
    const key = this.requireCacheKey(cacheKey);
    const database = await this.openDatabase();
    await this.deleteRecord(database, key);
    this.changes.next({ key, file: null });
  }

  private requireCacheKey(cacheKey: string): string {
    if (typeof cacheKey !== 'string' || !cacheKey.trim())
      throw new Error('The CustomModel setting has no IndexedDB key.');
    return cacheKey.trim();
  }

  private openDatabase(): Promise<IDBDatabase> {
    if (this.databasePromise)
      return this.databasePromise;
    if (typeof indexedDB === 'undefined')
      return Promise.reject(new Error('IndexedDB is not available in this browser.'));

    this.databasePromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(CUSTOM_MODEL_DATABASE_NAME, CUSTOM_MODEL_DATABASE_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(CUSTOM_MODEL_STORE_NAME))
          database.createObjectStore(CUSTOM_MODEL_STORE_NAME);
      };
      request.onsuccess = () => {
        const database = request.result;
        database.onversionchange = () => {
          database.close();
          this.databasePromise = null;
        };
        resolve(database);
      };
      request.onerror = () => {
        this.databasePromise = null;
        reject(request.error || new Error('Could not open the custom-model cache.'));
      };
    });
    return this.databasePromise;
  }

  private readRecord(database: IDBDatabase, key: string): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const transaction = database.transaction(CUSTOM_MODEL_STORE_NAME, 'readonly');
      const request = transaction.objectStore(CUSTOM_MODEL_STORE_NAME).get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Could not read the cached custom model.'));
    });
  }

  private writeRecord(database: IDBDatabase, key: string, record: CachedCustomModelRecord): Promise<void> {
    return new Promise((resolve, reject) => {
      const transaction = database.transaction(CUSTOM_MODEL_STORE_NAME, 'readwrite');
      transaction.objectStore(CUSTOM_MODEL_STORE_NAME).put(record, key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error || new Error('Could not cache the custom model.'));
      transaction.onabort = () => reject(transaction.error || new Error('Caching the custom model was aborted.'));
    });
  }

  private deleteRecord(database: IDBDatabase, key: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const transaction = database.transaction(CUSTOM_MODEL_STORE_NAME, 'readwrite');
      transaction.objectStore(CUSTOM_MODEL_STORE_NAME).delete(key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error || new Error('Could not clear the cached custom model.'));
      transaction.onabort = () => reject(transaction.error || new Error('Clearing the custom model was aborted.'));
    });
  }

  private isCachedModelRecord(value: unknown): value is CachedCustomModelRecord {
    if (!value || typeof value !== 'object')
      return false;
    const record = value as Partial<CachedCustomModelRecord>;
    return record.blob instanceof Blob
      && typeof record.name === 'string'
      && record.name.length > 0
      && typeof record.type === 'string'
      && typeof record.lastModified === 'number'
      && Number.isFinite(record.lastModified);
  }
}
