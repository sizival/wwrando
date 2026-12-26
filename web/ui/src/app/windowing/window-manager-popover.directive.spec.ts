import { ChangeDetectionStrategy, Component, ElementRef } from '@angular/core';
import { ComponentFixture, fakeAsync, flushMicrotasks, TestBed, tick } from '@angular/core/testing';
import { OverlayContainer, OverlayModule } from '@angular/cdk/overlay';
import { MatSelect, MatSelectModule } from '@angular/material/select';
import { By } from '@angular/platform-browser';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { WindowManagerPopoverDirective, WindowManagerPopoverPanelComponent } from './window-manager-popover.directive';

describe('WindowManagerPopoverDirective delay', () => {
  let directive: WindowManagerPopoverDirective;
  let show: jasmine.Spy;

  beforeEach(() => {
    directive = new WindowManagerPopoverDirective(new ElementRef(document.createElement('button')), null);
    directive.windowManagerPopoverTrigger = 'hint';
    show = spyOn(directive, 'show');
  });

  it('waits 700ms for hover or focus without restarting on duplicate events', fakeAsync(() => {
    directive.onHintStart();
    tick(400);
    directive.onHintStart();
    expect(show).not.toHaveBeenCalled();
    tick(300);
    expect(show).toHaveBeenCalledTimes(1);
  }));

  it('cancels a pending hint on leave or blur', fakeAsync(() => {
    directive.onHintStart();
    tick(400);
    directive.onHintEnd();
    tick(700);
    expect(show).not.toHaveBeenCalled();
  }));

  it('cancels pending hints when disabled or destroyed', fakeAsync(() => {
    directive.onHintStart();
    directive.windowManagerPopoverTrigger = 'noop';
    directive.ngOnChanges();
    tick(700);
    expect(show).not.toHaveBeenCalled();
    directive.windowManagerPopoverTrigger = 'hint';
    directive.onHintStart();
    directive.ngOnDestroy();
    tick(700);
    expect(show).not.toHaveBeenCalled();
  }));

  it('opens click popovers immediately', () => {
    directive.windowManagerPopoverTrigger = 'click';
    directive.onClick(new MouseEvent('click'));
    expect(show).toHaveBeenCalledTimes(1);
  });

  it('anchors pointer clicks at the interaction point', () => {
    directive.windowManagerPopoverTrigger = 'click';
    directive.onClick(new MouseEvent('click', { clientX: 240, clientY: 160, detail: 1 }));
    expect(show).toHaveBeenCalledOnceWith({ x: 240, y: 160 });
  });

  it('anchors list help to the host regardless of which row was clicked', () => {
    directive.windowManagerPopoverTrigger = 'click';
    directive.windowManagerPopoverAnchor = 'host';
    directive.onClick(new MouseEvent('click', { clientX: 240, clientY: 160, detail: 1 }));
    directive.onClick(new MouseEvent('click', { clientX: 320, clientY: 480, detail: 1 }));
    expect(show.calls.allArgs()).toEqual([[undefined], [undefined]]);
  });
});

@Component({
  template: `
    <mat-select [multiple]="multiple" [disabled]="disabled"
      windowManagerPopover="Dropdown help" [windowManagerPopoverTrigger]="trigger">
      <mat-option value="first">First</mat-option>
      <mat-option value="second">Second</mat-option>
    </mat-select>
    <button type="button" windowManagerPopover="Setting help" windowManagerPopoverAnchor="host">Info</button>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
})
class SelectPopoverTestComponent {
  multiple = false;
  disabled = false;
  trigger = 'click';
}

describe('WindowManagerPopoverDirective with Material dropdowns', () => {
  let fixture: ComponentFixture<SelectPopoverTestComponent>;
  let select: MatSelect;
  let overlayContainer: OverlayContainer;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [MatSelectModule, OverlayModule],
      declarations: [SelectPopoverTestComponent, WindowManagerPopoverDirective, WindowManagerPopoverPanelComponent],
      providers: [provideNoopAnimations()],
    });
    overlayContainer = TestBed.inject(OverlayContainer);
  });

  afterEach(() => {
    fixture?.destroy();
    overlayContainer.ngOnDestroy();
  });

  function createSelect(settings: Partial<SelectPopoverTestComponent> = {}) {
    fixture = TestBed.createComponent(SelectPopoverTestComponent);
    Object.assign(fixture.componentInstance, settings);
    fixture.detectChanges();
    select = fixture.debugElement.query(By.directive(MatSelect)).componentInstance;
  }

  function openSelect() {
    select.open();
    fixture.detectChanges();
    flushMicrotasks();
    fixture.detectChanges();
  }

  function tooltip() {
    return document.querySelector('window-manager-popover-panel');
  }

  it('closes click help on a second click on its button or a click outside', fakeAsync(() => {
    createSelect();
    const button: HTMLButtonElement = fixture.nativeElement.querySelector('button');

    button.click();
    expect(tooltip()?.textContent).toBe('Setting help');
    button.click();
    flushMicrotasks();
    fixture.detectChanges();
    expect(tooltip()).toBeNull();

    button.click();
    expect(tooltip()).not.toBeNull();
    fixture.nativeElement.click();
    flushMicrotasks();
    fixture.detectChanges();
    expect(tooltip()).toBeNull();
  }));

  it('positions populated content before revealing it', fakeAsync(() => {
    createSelect();
    openSelect();
    expect(tooltip().classList).toContain('is-positioned');
  }));

  it('dismisses the tooltip when the dropdown backdrop closes the select', fakeAsync(() => {
    createSelect();
    openSelect();
    expect(tooltip()).not.toBeNull();
    // Native CDK popovers place this backdrop beneath the mat-select in the
    // DOM. Its click bubbles through the tooltip's host after closing.
    document.querySelector<HTMLElement>('.cdk-overlay-backdrop').click();
    flushMicrotasks();
    fixture.detectChanges();
    expect(select.panelOpen).toBeFalse();
    expect(tooltip()).toBeNull();
  }));

  it('dismisses the tooltip after selecting an option', fakeAsync(() => {
    createSelect();
    openSelect();
    select.options.last._getHostElement().click();
    flushMicrotasks();
    fixture.detectChanges();
    expect(select.value).toBe('second');
    expect(select.panelOpen).toBeFalse();
    expect(tooltip()).toBeNull();
  }));

  it('keeps the tooltip open while selecting multiple options', fakeAsync(() => {
    createSelect({ multiple: true });
    openSelect();
    select.options.last._getHostElement().click();
    flushMicrotasks();
    fixture.detectChanges();
    expect(select.panelOpen).toBeTrue();
    expect(select.value).toEqual(['second']);
    expect(tooltip()).not.toBeNull();
    select.close();
    flushMicrotasks();
    fixture.detectChanges();
    expect(tooltip()).toBeNull();
  }));

  it('follows keyboard or programmatic opens and closes without requiring a click', fakeAsync(() => {
    createSelect();
    openSelect();
    expect(tooltip()).not.toBeNull();
    select.close();
    flushMicrotasks();
    fixture.detectChanges();
    expect(tooltip()).toBeNull();
    openSelect();
    expect(document.querySelectorAll('window-manager-popover-panel').length).toBe(1);
  }));

  it('does not show a tooltip when clicking a disabled select', fakeAsync(() => {
    createSelect({ disabled: true });
    fixture.nativeElement.querySelector('.mat-mdc-select-trigger').click();
    flushMicrotasks();
    expect(select.panelOpen).toBeFalse();
    expect(tooltip()).toBeNull();
  }));

  it('honors a noop trigger when opening the select', fakeAsync(() => {
    createSelect({ trigger: 'noop' });
    openSelect();
    expect(select.panelOpen).toBeTrue();
    expect(tooltip()).toBeNull();
  }));

  it('cleans up the tooltip and select subscription on destruction', fakeAsync(() => {
    createSelect();
    openSelect();
    fixture.destroy();
    select.openedChange.emit(true);
    expect(tooltip()).toBeNull();
  }));
});
