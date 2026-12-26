import { Injectable } from '@angular/core';
import * as JSZip from 'jszip';
import { parse as parseYaml } from 'yaml';

import {
  colorsEqual,
  exchangeMaskedPixels,
  parseRGBColor,
  RGBColor,
} from './player-model-preview.utils';

export type ModelVariantName = 'hero' | 'casual';

export interface PreviewAsset {
  key: string;
  load: () => Promise<Blob>;
}

export interface PlayerModelVariant {
  colors: Record<string, RGBColor>;
  presets: Record<string, Record<string, RGBColor>>;
  preview: PreviewAsset | null;
  masks: Record<string, PreviewAsset>;
}

export interface PlayerModelData {
  name: string;
  author: string;
  comment: string;
  casualClothesOptionText: string;
  disableCasualClothes: boolean;
  isCustom: boolean;
  variants: Record<ModelVariantName, PlayerModelVariant>;
}

interface DecodedImage {
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
}

const MAX_METADATA_SIZE = 1024 * 1024;
const MAX_MODEL_ZIP_SIZE = 512 * 1024 * 1024;
const MAX_PREVIEW_PIXELS = 4096 * 4096;

@Injectable({ providedIn: 'root' })
export class PlayerModelPreviewService {
  private imageCache = new Map<string, Promise<DecodedImage>>();
  private customImageCaches = new WeakMap<PlayerModelData, Map<string, Promise<DecodedImage>>>();
  private customModelCache = new WeakMap<Blob, Promise<PlayerModelData>>();

  async loadBundledLink(): Promise<PlayerModelData> {
    const metadataUrl = this.bundledUrl('link_metadata.txt');
    const response = await fetch(metadataUrl);
    if (!response.ok)
      throw new Error(`Could not load Link preview metadata (${response.status}).`);
    const metadataText = await response.text();
    if (/^\s*<!doctype\s+html|^\s*<html[\s>]/i.test(metadataText))
      throw new Error("Could not load Link preview metadata (the server returned the application page instead).");
    return this.buildModelData(
      'Link',
      this.parseMetadata(metadataText),
      false,
      path => this.urlAsset(path),
    );
  }

  async loadCustomModel(source: File): Promise<PlayerModelData> {
    if (!/\.zip$/i.test(source.name))
      throw new Error("Custom player models must be ZIP files.");
    if (source.size > MAX_MODEL_ZIP_SIZE)
      throw new Error("The selected custom model ZIP is too large to preview.");

    let cached = this.customModelCache.get(source);
    if (!cached) {
      cached = this.parseCustomModel(source);
      this.customModelCache.set(source, cached);
      cached.catch(() => this.customModelCache.delete(source));
    }
    return cached;
  }

  private async parseCustomModel(source: File): Promise<PlayerModelData> {

    const zip = await JSZip.loadAsync(source, { checkCRC32: false, createFolders: false });
    const filesByNormalizedName = new Map<string, any>();
    for (const name of Object.keys(zip.files)) {
      const entry = zip.files[name];
      const normalizedName = this.normalizeZipPath(name);
      if (!entry.dir && !normalizedName.startsWith('__MACOSX/'))
        filesByNormalizedName.set(normalizedName, entry);
    }

    const metadataCandidates = Array.from(filesByNormalizedName.keys()).filter(path =>
      path === 'metadata.txt' || path.endsWith('/metadata.txt')
    );
    const modelCandidates = metadataCandidates.filter(metadataPath => {
      const root = metadataPath.slice(0, -'metadata.txt'.length);
      return filesByNormalizedName.has(root + 'Link.arc');
    });

    if (modelCandidates.length === 0)
      throw new Error("The ZIP does not contain a model folder with Link.arc and metadata.txt.");
    if (modelCandidates.length > 1)
      throw new Error("Model packs are not supported by this picker. Select a ZIP containing one model.");

    const metadataPath = modelCandidates[0];
    const root = metadataPath.slice(0, -'metadata.txt'.length);
    const metadataEntry = filesByNormalizedName.get(metadataPath);
    const metadataText = await metadataEntry.async('string');
    if (metadataText.length > MAX_METADATA_SIZE)
      throw new Error("The custom model metadata.txt is unexpectedly large.");

    const rootParts = root.split('/').filter(Boolean);
    const fileName = source.name.replace(/\.zip$/i, '');
    const modelName = rootParts[rootParts.length - 1] || fileName;

    const model = this.buildModelData(
      modelName,
      this.parseMetadata(metadataText),
      true,
      path => {
        const normalizedPath = this.normalizeZipPath(root + path);
        const entry = filesByNormalizedName.get(normalizedPath);
        if (!entry)
          return null;
        return {
          key: normalizedPath,
          load: async () => new Blob([await entry.async('uint8array')], { type: 'image/png' }),
        };
      },
    );
    this.customImageCaches.set(model, new Map());
    return model;
  }

  async renderPreview(
    model: PlayerModelData,
    variantName: ModelVariantName,
    selectedColors: Record<string, unknown>,
  ): Promise<ImageData | null> {
    const variant = model.variants[variantName];
    if (!variant.preview)
      return null;

    const base = await this.loadImage(model, variant.preview);
    const outputPixels = new Uint8ClampedArray(base.pixels);

    for (const [colorName, baseColor] of Object.entries(variant.colors)) {
      const replacementColor = parseRGBColor(selectedColors[colorName]);
      if (!replacementColor || colorsEqual(baseColor, replacementColor))
        continue;

      const maskAsset = variant.masks[colorName];
      if (!maskAsset)
        throw new Error(`Preview mask not found for ${colorName}.`);
      const mask = await this.loadImage(model, maskAsset);
      if (mask.width !== base.width || mask.height !== base.height)
        throw new Error(`Preview mask for ${colorName} is not the same size as the preview image.`);
      exchangeMaskedPixels(outputPixels, mask.pixels, baseColor, replacementColor);
    }

    return new ImageData(outputPixels, base.width, base.height);
  }

  private buildModelData(
    name: string,
    metadata: Record<string, any>,
    isCustom: boolean,
    assetForPath: (path: string) => PreviewAsset | null,
  ): PlayerModelData {
    return {
      name,
      author: typeof metadata.author === 'string' ? metadata.author : '',
      comment: typeof metadata.comment === 'string' ? metadata.comment : '',
      casualClothesOptionText: typeof metadata.casual_clothes_option_text === 'string'
        ? metadata.casual_clothes_option_text.slice(0, 28)
        : 'Casual Clothes',
      disableCasualClothes: metadata.disable_casual_clothes === true,
      isCustom,
      variants: {
        hero: this.buildVariant(metadata, 'hero', assetForPath),
        casual: this.buildVariant(metadata, 'casual', assetForPath),
      },
    };
  }

  private buildVariant(
    metadata: Record<string, any>,
    variantName: ModelVariantName,
    assetForPath: (path: string) => PreviewAsset | null,
  ): PlayerModelVariant {
    const colors = this.parseColorMap(metadata[`${variantName}_custom_colors`]);
    const presets: Record<string, Record<string, RGBColor>> = {};
    const rawPresets = metadata[`${variantName}_color_presets`];
    if (rawPresets && typeof rawPresets === 'object' && !Array.isArray(rawPresets)) {
      for (const [presetName, presetColors] of Object.entries(rawPresets))
        presets[presetName] = this.parseColorMap(presetColors);
    }

    const masks: Record<string, PreviewAsset> = {};
    for (const colorName of Object.keys(colors)) {
      const mask = assetForPath(`preview/preview_${variantName}_${colorName}.png`);
      if (mask)
        masks[colorName] = mask;
    }

    return {
      colors,
      presets,
      preview: assetForPath(`preview/preview_${variantName}.png`),
      masks,
    };
  }

  private parseColorMap(value: unknown): Record<string, RGBColor> {
    const colors: Record<string, RGBColor> = {};
    if (!value || typeof value !== 'object' || Array.isArray(value))
      return colors;
    for (const [name, rawColor] of Object.entries(value)) {
      const color = this.parseMetadataColor(rawColor);
      if (!color)
        throw new Error(`Invalid base color for ${name}: ${String(rawColor)}`);
      colors[name] = color;
    }
    return colors;
  }

  private parseMetadataColor(value: unknown): RGBColor | null {
    if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 0xFFFFFF)
      return [value >>> 16, (value >>> 8) & 0xFF, value & 0xFF];
    if (typeof value !== 'string')
      return null;
    const match = /^0x([0-9A-F]{6})$/i.exec(value);
    if (!match)
      return null;
    const packed = Number.parseInt(match[1], 16);
    return [packed >>> 16, (packed >>> 8) & 0xFF, packed & 0xFF];
  }

  private parseMetadata(metadataText: string): Record<string, any> {
    const oldColorFormat = /^[ \t]+\S[^:\n]*:[ \t]+"?[0-9A-F]{6}"?[ \t]*$/im;
    const newColorFormat = /^[ \t]+\S[^:\n]*:[ \t]+0x[0-9A-F]{6}[ \t]*$/im;
    let normalized = metadataText;
    if (oldColorFormat.test(metadataText) && !newColorFormat.test(metadataText)) {
      normalized = normalized.replace(
        /^([ \t]+\S[^:\n]*:[ \t]+)"?([0-9A-F]{6})"?[ \t]*$/gim,
        (_match, prefix, hexColor) => `${prefix}0x${hexColor}`,
      );
    }
    normalized = normalized.replace(/\t/g, '  ');
    const metadata = parseYaml(normalized, { maxAliasCount: 100 });
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata))
      throw new Error("metadata.txt must contain a YAML object.");
    return metadata;
  }

  private urlAsset(path: string): PreviewAsset {
    const url = this.bundledUrl(path);
    return {
      key: url,
      load: async () => {
        const response = await fetch(url);
        if (!response.ok)
          throw new Error(`Could not load preview asset ${path} (${response.status}).`);
        return response.blob();
      },
    };
  }

  private bundledUrl(path: string): string {
    // The website sets <base> to /angular/<branch>/<version>/app/.
    // Resolving against it also supports ng serve and Electron's local assets.
    return new URL(`assets/model-preview/link/${path}`, document.baseURI).toString();
  }

  private normalizeZipPath(path: string): string {
    return path.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  }

  private loadImage(model: PlayerModelData, asset: PreviewAsset): Promise<DecodedImage> {
    let cache = this.imageCache;
    if (model.isCustom) {
      let customCache = this.customImageCaches.get(model);
      if (!customCache) {
        customCache = new Map();
        this.customImageCaches.set(model, customCache);
      }
      cache = customCache;
    }

    let cached = cache.get(asset.key);
    if (!cached) {
      cached = asset.load().then(blob => this.decodeImage(blob));
      cache.set(asset.key, cached);
      cached.catch(() => {
        if (cache.get(asset.key) === cached)
          cache.delete(asset.key);
      });
    }
    return cached;
  }

  private async decodeImage(blob: Blob): Promise<DecodedImage> {
    let drawable: CanvasImageSource;
    let cleanup: (() => void) | null = null;

    try {
      if (typeof createImageBitmap === 'function') {
        const bitmap = await createImageBitmap(blob);
        drawable = bitmap;
        cleanup = () => bitmap.close();
      }
      else {
        const url = URL.createObjectURL(blob);
        cleanup = () => URL.revokeObjectURL(url);
        const image = new Image();
        image.src = url;
        await image.decode();
        drawable = image;
      }

      const width = (drawable as any).width;
      const height = (drawable as any).height;
      if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || width * height > MAX_PREVIEW_PIXELS)
        throw new Error("The model preview image has invalid or excessively large dimensions.");
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context)
        throw new Error("Canvas rendering is not available in this browser.");
      context.drawImage(drawable, 0, 0);
      const imageData = context.getImageData(0, 0, width, height);
      return { width, height, pixels: imageData.data };
    }
    finally {
      cleanup?.();
    }
  }
}
