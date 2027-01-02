import {
  AfterViewInit,
  Component,
  ElementRef,
  EventEmitter,
  Input,
  OnChanges,
  OnDestroy,
  Output,
  SimpleChanges,
  ViewChild,
  ChangeDetectionStrategy
} from '@angular/core';
import { Subscription } from 'rxjs';

import { CustomPlayerModelCacheService } from './custom-player-model-cache.service';
import {
  ModelVariantName,
  PlayerModelData,
  PlayerModelPreviewService,
  PlayerModelVariant,
} from './player-model-preview.service';
import {
  colorsEqual,
  formatRGBColor,
  hsvShiftColor,
  parseRGBColor,
  randomColorShifts,
} from './player-model-preview.utils';

@Component({
  selector: 'wwr-player-model-preview',
  templateUrl: './player-model-preview.component.html',
  styleUrls: ['./player-model-preview.component.scss'],
  changeDetection: ChangeDetectionStrategy.Eager,
  // This application still registers components through GeneratorModule.
  standalone: false,
})
export class PlayerModelPreviewComponent implements OnChanges, AfterViewInit, OnDestroy {
  @Input() modelSource: unknown = '';
  @Input() casualClothes = false;
  @Input() casualClothesEnabled = true;
  @Input() linkColors: Record<string, unknown> = {};
  @Input() customModelColors: Record<string, unknown> = {};

  @Output() linkColorsChange = new EventEmitter<Record<string, string>>();
  @Output() customModelColorsChange = new EventEmitter<Record<string, string>>();
  @Output() casualClothesChange = new EventEmitter<boolean>();

  readonly inlineDetailsCharacterLimit = 180;

  private previewCanvas: ElementRef<HTMLCanvasElement> | null = null;

  @ViewChild('previewCanvas')
  set previewCanvasRef(canvas: ElementRef<HTMLCanvasElement> | undefined) {
    this.previewCanvas = canvas || null;

    // The preview body is removed while a model is loading. Redraw when its
    // canvas is recreated; the load can otherwise finish before Angular has
    // put the new canvas back in the DOM.
    if (canvas && this.viewReady)
      void this.renderPreview();
  }

  model: PlayerModelData | null = null;
  selectedColors: Record<string, string> = {};
  selectedPreset = 'Default';
  loading = true;
  previewAvailable = false;
  errorMessage = '';

  private viewReady = false;
  private loadSequence = 0;
  private renderSequence = 0;
  private previewRenderFrame: number | null = null;
  private cacheChangesSubscription: Subscription;

  constructor(
    private previewService: PlayerModelPreviewService,
    private customModelCache: CustomPlayerModelCacheService,
  ) {
    this.cacheChangesSubscription = this.customModelCache.changes.subscribe(change => {
      if (typeof this.modelSource === 'string' && this.modelSource.trim() === change.key)
        void this.loadModel(change.file);
    });
  }

  ngAfterViewInit(): void {
    this.viewReady = true;
    this.renderPreview();
  }

  ngOnDestroy(): void {
    this.cacheChangesSubscription.unsubscribe();
    if (this.previewRenderFrame !== null)
      cancelAnimationFrame(this.previewRenderFrame);
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes.modelSource) {
      this.loadModel();
      return;
    }

    if (changes.casualClothes && this.model) {
      if (this.model.disableCasualClothes && this.casualClothes) {
        this.casualClothesChange.emit(false);
        return;
      }
      this.activateVariant();
      return;
    }

    if ((changes.linkColors || changes.customModelColors) && this.model)
      this.initializeColors();
  }

  get activeVariantName(): ModelVariantName {
    return this.casualClothes && !this.model?.disableCasualClothes ? 'casual' : 'hero';
  }

  get activeVariant(): PlayerModelVariant | null {
    return this.model?.variants[this.activeVariantName] || null;
  }

  get colorNames(): string[] {
    return Object.keys(this.activeVariant?.colors || {});
  }

  get presetNames(): string[] {
    return Object.keys(this.activeVariant?.presets || {});
  }

  get modelDetails(): string {
    if (!this.model)
      return '';
    const details: string[] = [];
    if (this.model.author)
      details.push(`Author: ${this.model.author}`);
    if (this.model.comment)
      details.push(this.model.comment);
    return details.join(' — ');
  }

  onColorChanged(): void {
    if (this.previewRenderFrame !== null) {
      cancelAnimationFrame(this.previewRenderFrame);
      this.previewRenderFrame = null;
    }
    this.selectedPreset = 'Custom';
    this.emitColors();
    this.renderPreview();
  }

  previewColor(colorName: string, color: string): void {
    this.selectedColors[colorName] = color;
    this.selectedPreset = 'Custom';

    // Picker drags can fire faster than the browser can paint. Coalesce them
    // so the canvas stays responsive and always renders the latest color.
    if (this.previewRenderFrame !== null)
      return;
    this.previewRenderFrame = requestAnimationFrame(() => {
      this.previewRenderFrame = null;
      this.renderPreview();
    });
  }

  resetColor(colorName: string): void {
    const defaultColor = this.activeVariant?.colors[colorName];
    if (!defaultColor)
      return;
    this.selectedColors[colorName] = formatRGBColor(defaultColor);
    this.onColorChanged();
  }

  canResetColor(colorName: string): boolean {
    const currentColor = parseRGBColor(this.selectedColors[colorName]);
    const defaultColor = this.activeVariant?.colors[colorName];
    return !!currentColor && !!defaultColor && !colorsEqual(currentColor, defaultColor);
  }

  randomizeColor(colorName: string): void {
    const defaultColor = this.activeVariant?.colors[colorName];
    if (!defaultColor)
      return;
    const [hueShift, valueShift] = randomColorShifts(defaultColor);
    this.selectedColors[colorName] = formatRGBColor(hsvShiftColor(defaultColor, hueShift, valueShift));
    this.onColorChanged();
  }

  randomizeAllTogether(): void {
    const variant = this.activeVariant;
    if (!variant)
      return;
    const hueShift = this.randomInteger(0, 359);
    const valueShift = this.randomInteger(-40, 40);
    for (const [colorName, defaultColor] of Object.entries(variant.colors))
      this.selectedColors[colorName] = formatRGBColor(hsvShiftColor(defaultColor, hueShift, valueShift));
    this.selectedPreset = 'Custom';
    this.emitColors();
    this.renderPreview();
  }

  randomizeAllSeparately(): void {
    const variant = this.activeVariant;
    if (!variant)
      return;
    for (const [colorName, defaultColor] of Object.entries(variant.colors)) {
      const [hueShift, valueShift] = randomColorShifts(defaultColor);
      this.selectedColors[colorName] = formatRGBColor(hsvShiftColor(defaultColor, hueShift, valueShift));
    }
    this.selectedPreset = 'Custom';
    this.emitColors();
    this.renderPreview();
  }

  applyPreset(presetName: string): void {
    const variant = this.activeVariant;
    if (!variant)
      return;
    if (presetName === 'Custom') {
      this.selectedPreset = 'Custom';
      return;
    }
    const preset = presetName === 'Default' ? {} : variant.presets[presetName];
    if (presetName !== 'Default' && !preset)
      return;

    for (const [colorName, defaultColor] of Object.entries(variant.colors))
      this.selectedColors[colorName] = formatRGBColor(preset[colorName] || defaultColor);
    this.selectedPreset = presetName;
    this.emitColors();
    this.renderPreview();
  }

  setCasualClothes(casualClothes: boolean): void {
    if (!this.model || this.model.disableCasualClothes || !this.casualClothesEnabled)
      return;
    this.casualClothesChange.emit(casualClothes);
  }

  private async loadModel(cachedFile?: File | null): Promise<void> {
    const sequence = ++this.loadSequence;
    this.loading = true;
    this.errorMessage = '';
    this.previewAvailable = false;
    try {
      let file: File | null;
      if (cachedFile !== undefined) {
        file = cachedFile;
      }
      else {
        file = null;
        if (typeof this.modelSource === 'string' && this.modelSource.trim()) {
          file = await this.customModelCache.load(this.modelSource.trim());
          if (!file)
            throw new Error("The cached custom player model is unavailable. Select it again.");
        }
        else if (typeof this.modelSource !== 'string') {
          throw new Error("The custom player model setting contains an invalid cache key.");
        }
      }
      const model = file
        ? await this.previewService.loadCustomModel(file)
        : await this.previewService.loadBundledLink();
      if (sequence !== this.loadSequence)
        return;
      this.model = model;
      if (model.disableCasualClothes && this.casualClothes)
        this.casualClothesChange.emit(false);
      this.activateVariant();
    }
    catch (error) {
      if (sequence !== this.loadSequence)
        return;
      this.model = null;
      this.selectedColors = {};
      this.errorMessage = error instanceof Error ? error.message : String(error);
    }
    finally {
      if (sequence === this.loadSequence)
        this.loading = false;
    }
  }

  private activateVariant(): void {
    this.errorMessage = '';
    this.initializeColors();
  }

  private initializeColors(): void {
    const variant = this.activeVariant;
    if (!variant)
      return;
    const sourceColors = this.model?.isCustom ? this.customModelColors : this.linkColors;
    const colors: Record<string, string> = {};
    let hasCustomColor = false;
    for (const [colorName, defaultColor] of Object.entries(variant.colors)) {
      const sourceColor = parseRGBColor(sourceColors?.[colorName]);
      const selectedColor = sourceColor || defaultColor;
      colors[colorName] = formatRGBColor(selectedColor);
      hasCustomColor ||= !colorsEqual(selectedColor, defaultColor);
    }
    this.selectedColors = colors;
    this.selectedPreset = hasCustomColor ? this.matchingPreset() || 'Custom' : 'Default';
    this.emitColors();
    this.renderPreview();
  }

  private matchingPreset(): string | null {
    const variant = this.activeVariant;
    if (!variant)
      return null;
    for (const [presetName, preset] of Object.entries(variant.presets)) {
      const matches = Object.entries(variant.colors).every(([colorName, defaultColor]) => {
        const selectedColor = parseRGBColor(this.selectedColors[colorName]);
        return !!selectedColor && colorsEqual(selectedColor, preset[colorName] || defaultColor);
      });
      if (matches)
        return presetName;
    }
    return null;
  }

  private emitColors(): void {
    const colors = { ...this.selectedColors };
    if (this.model?.isCustom)
      this.customModelColorsChange.emit(colors);
    else
      this.linkColorsChange.emit(colors);
  }

  private async renderPreview(): Promise<void> {
    if (!this.viewReady || !this.model)
      return;
    const sequence = ++this.renderSequence;
    this.errorMessage = '';
    try {
      const imageData = await this.previewService.renderPreview(
        this.model,
        this.activeVariantName,
        this.selectedColors,
      );
      if (sequence !== this.renderSequence)
        return;
      this.previewAvailable = imageData !== null;
      if (!imageData)
        return;
      const canvas = this.previewCanvas?.nativeElement;
      if (!canvas)
        return;
      canvas.width = imageData.width;
      canvas.height = imageData.height;
      const context = canvas.getContext('2d');
      if (!context)
        throw new Error("Canvas rendering is not available in this browser.");
      context.putImageData(imageData, 0, 0);
    }
    catch (error) {
      if (sequence !== this.renderSequence)
        return;
      this.previewAvailable = false;
      this.errorMessage = error instanceof Error ? error.message : String(error);
    }
  }

  private randomInteger(minimum: number, maximum: number): number {
    return Math.floor(Math.random() * (maximum - minimum + 1)) + minimum;
  }
}
