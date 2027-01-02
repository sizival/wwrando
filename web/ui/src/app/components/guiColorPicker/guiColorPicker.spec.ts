import { GUIColorPickerComponent } from './guiColorPicker';
import { CdkConnectedOverlay } from '@angular/cdk/overlay';

describe('GUIColorPickerComponent', () => {
  let component: GUIColorPickerComponent;

  beforeEach(() => {
    component = new GUIColorPickerComponent();
    component.colorValue = '255, 255, 255';
  });

  afterEach(() => component.ngOnDestroy());

  describe('popover reveal', () => {
    let frame: FrameRequestCallback | null;
    let popover: HTMLElement;
    let editorBounds: jasmine.Spy;
    let overlayBounds: jasmine.Spy;

    function paint(timestamp: number) {
      const callback = frame;
      frame = null;
      callback?.(timestamp);
    }

    beforeEach(() => {
      frame = null;
      spyOn(window, 'requestAnimationFrame').and.callFake(callback => {
        frame = callback;
        return 1;
      });
      spyOn(window, 'cancelAnimationFrame').and.callFake(() => { frame = null; });
      const element = document.createElement('div');
      element.innerHTML = '<section class="wwr-color-popover"><color-picker><div class="color-picker"></div></color-picker></section>';
      popover = element.querySelector('.wwr-color-popover');
      editorBounds = spyOn(element.querySelector('.color-picker'), 'getBoundingClientRect')
        .and.returnValue(new DOMRect(0, 0, 240, 320));
      overlayBounds = spyOn(element, 'getBoundingClientRect')
        .and.returnValue(new DOMRect(100, 200, 264, 370));
      component.openColorPicker(0);
      component.watchPickerSize({
        overlayRef: { overlayElement: element, updatePosition: jasmine.createSpy('updatePosition') },
      } as unknown as CdkConnectedOverlay);
    });

    it('waits for size and position to settle before revealing', () => {
      paint(0);
      paint(40);
      expect(popover.classList.contains('is-positioned')).toBeFalse();
      editorBounds.and.returnValue(new DOMRect(0, 0, 240, 340));
      paint(50);
      overlayBounds.and.returnValue(new DOMRect(100, 180, 264, 390));
      paint(90);
      paint(130);
      expect(popover.classList.contains('is-positioned')).toBeFalse();
      paint(150);
      expect(popover.classList.contains('is-positioned')).toBeTrue();
      expect(frame).toBeNull();
    });

    it('keeps a slow-loading editor hidden until it has stable dimensions', () => {
      editorBounds.and.returnValue(new DOMRect());
      for (let timestamp = 0; timestamp <= 300; timestamp += 16) paint(timestamp);
      expect(popover.classList.contains('is-positioned')).toBeFalse();
      editorBounds.and.returnValue(new DOMRect(0, 0, 240, 320));
      paint(320);
      paint(350);
      expect(popover.classList.contains('is-positioned')).toBeFalse();
      paint(384);
      expect(popover.classList.contains('is-positioned')).toBeTrue();
    });

    it('cancels a pending reveal when closed', () => {
      paint(0);
      component.closeColorPicker();
      paint(60);
      expect(frame).toBeNull();
      expect(popover.classList.contains('is-positioned')).toBeFalse();
    });
  });

  it('previews edits immediately and commits once when the editor closes', () => {
    const preview = spyOn(component.colorValuePreview, 'emit');
    const commit = spyOn(component.colorValueChange, 'emit');
    component.openColorPicker(0);
    component.pickNewColor('rgb(10, 20, 30)');
    expect(preview).toHaveBeenCalledOnceWith('10, 20, 30');
    expect(commit).not.toHaveBeenCalled();
    component.closeColorPicker();
    component.closeColorPicker(); // CDK detach can follow Done/backdrop/Escape.
    expect(commit).toHaveBeenCalledOnceWith('10, 20, 30');
    expect(component.activeColorIndex).toBeNull();
  });

  it('updates the selected array swatch without changing its siblings', () => {
    component.colorArraySize = 2;
    component.colorValue = ['1, 2, 3', '4, 5, 6'];
    component.openColorPicker(1);
    component.pickNewColor('rgb(7,8,9)', 1);
    expect(component.activeColorIndex).toBe(1);
    expect(component.pickerColors).toEqual(['1, 2, 3', '7, 8, 9']);
  });

  it('does not open or randomize disabled colors', () => {
    component.disabled = true;
    component.openColorPicker(0);
    component.randomizeColors();
    expect(component.activeColorIndex).toBeNull();
    expect(component.colorValue).toBe('255, 255, 255');
  });
});
