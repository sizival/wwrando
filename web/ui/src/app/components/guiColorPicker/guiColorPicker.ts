import { Component, Input, Output, EventEmitter, OnDestroy, ChangeDetectionStrategy } from '@angular/core';
import { CdkConnectedOverlay, ConnectedPosition } from '@angular/cdk/overlay';

@Component({
  selector: 'wwr-gui-color-picker',
  templateUrl: './guiColorPicker.html',
  styleUrls: ['./guiColorPicker.scss'],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false
})
export class GUIColorPickerComponent implements OnDestroy {
  @Input() tooltip: any = 'tooltip';
  @Input() tooltipComponent: any = null;
  @Input() label = 'Color';
  @Input() disabled = false;
  @Input() colorArraySize: number = null;
  @Input() colorValue: any = null;
  @Input() showRandomize = true;

  @Output() colorValueChange = new EventEmitter<any>();
  @Output() colorValuePreview = new EventEmitter<any>();

  activeColorIndex: number | null = null;
  private pickerResizeObserver: ResizeObserver;
  private pickerPositionFrame: number | null = null;
  readonly pickerPositions: ConnectedPosition[] = [
    { originX: 'center', originY: 'bottom', overlayX: 'center', overlayY: 'top', offsetY: 8 },
    { originX: 'center', originY: 'top', overlayX: 'center', overlayY: 'bottom', offsetY: -8 },
  ];

  get pickerColors(): string[] {
    return this.colorArraySize === null ? [this.colorValue] : this.colorValue;
  }

  openColorPicker(index: number) {
    if (!this.disabled) {
      if (this.pickerPositionFrame !== null)
        cancelAnimationFrame(this.pickerPositionFrame);
      this.pickerPositionFrame = null;
      this.activeColorIndex = index;
    }
  }

  watchPickerSize(overlay: CdkConnectedOverlay) {
    this.pickerResizeObserver?.disconnect();
    if (this.pickerPositionFrame !== null)
      cancelAnimationFrame(this.pickerPositionFrame);

    const overlayElement = overlay.overlayRef.overlayElement;
    const popover = overlayElement.querySelector<HTMLElement>('.wwr-color-popover');
    popover?.classList.remove('is-positioned');

    // ngx-color-picker creates its inline editor after the CDK overlay has
    // attached. Its first dimensions can still change over subsequent frames.
    // Keep positioning while hidden until the layout has been stable for 50ms.
    let previousLayout = '';
    let stableSince = 0;
    const positionWhenReady = (timestamp: number) => {
      const editor = overlayElement.querySelector<HTMLElement>('color-picker .color-picker');
      const editorRect = editor?.getBoundingClientRect();
      if (!editorRect?.width || !editorRect.height) {
        previousLayout = '';
        this.pickerPositionFrame = requestAnimationFrame(positionWhenReady);
        return;
      }
      overlay.overlayRef.updatePosition();
      const rect = overlayElement.getBoundingClientRect();
      const layout = [editorRect.width, editorRect.height, rect.x, rect.y, rect.width, rect.height].join(',');
      if (layout !== previousLayout) {
        previousLayout = layout;
        stableSince = timestamp;
      }
      if (timestamp - stableSince < 50) {
        this.pickerPositionFrame = requestAnimationFrame(positionWhenReady);
        return;
      }
      this.pickerPositionFrame = null;
      popover?.classList.add('is-positioned');
    };
    this.pickerPositionFrame = requestAnimationFrame(positionWhenReady);

    // Continue following size changes such as input-format toggles.
    this.pickerResizeObserver = new ResizeObserver(() => overlay.overlayRef.updatePosition());
    this.pickerResizeObserver.observe(overlayElement);
  }

  closeColorPicker() {
    if (this.activeColorIndex === null) return;
    this.pickerResizeObserver?.disconnect();
    if (this.pickerPositionFrame !== null) {
      cancelAnimationFrame(this.pickerPositionFrame);
      this.pickerPositionFrame = null;
    }
    this.activeColorIndex = null;
    this.colorValueChange.emit(this.colorValue);
  }

  ngOnDestroy() {
    this.pickerResizeObserver?.disconnect();
    if (this.pickerPositionFrame !== null)
      cancelAnimationFrame(this.pickerPositionFrame);
  }

  pickNewColor(newColor: string, colorIndex: number = null) {

    //console.log("Picked new color:", newColor, "colorIndex:", colorIndex);

    if (colorIndex != null) {
      this.colorValue[colorIndex] = this.convertPickerRGBToValueRGB(newColor);
    }
    else {
      this.colorValue = this.convertPickerRGBToValueRGB(newColor);
    }

    // Let consumers update visual previews while the picker is still open.
    // colorValueChange remains the committed event emitted when it closes.
    this.colorValuePreview.emit(this.colorValue);
  }

  randomizeColors() {

    if (this.disabled)
      return;

    //Randomize all colors, then emit event
    if (this.colorArraySize != null) {
      //Array colors. Randomize each one
      for (let i = 0; i < this.colorArraySize; i++) {
        this.colorValue[i] = this.generateRandomColor();
      }
    }
    else {
      //Single color picker
      this.colorValue = this.generateRandomColor();
    }

    this.colorValueChange.emit(this.colorValue);
  }

  getRGBDisplayValue(inputColor: string) {
    //Remove spaces to optimize string length
    const stringSplit = inputColor.split(",").map(channel => channel.trim());
    return stringSplit.join(",");
  }

  convertValueRGBToColorPickerRGB(inputColor: string) {
    return `rgb(${inputColor})`;
  }

  convertPickerRGBToValueRGB(pickerColor: string) {
    let reducedString = pickerColor.replace("rgb(", "").replace(")", "");

    //Add space after commas to match setting spec
    const stringSplit = reducedString.split(",").map(channel => channel.trim());
    return stringSplit.join(", ");
  }

  generateRandomColor() {
    let colors = [Math.floor(Math.random() * 256), Math.floor(Math.random() * 256), Math.floor(Math.random() * 256)];
    return colors.join(", ");
  }
}
