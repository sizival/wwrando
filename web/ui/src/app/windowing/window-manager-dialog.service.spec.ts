import { Overlay } from '@angular/cdk/overlay';
import { MatDialog } from '@angular/material/dialog';
import { Subject } from 'rxjs';

import { WindowManagerDialogService } from './window-manager-dialog.service';

class TestDialogComponent {}

describe('WindowManagerDialogService', () => {
  let closed: Subject<any>;
  let backdropClicks: Subject<MouseEvent>;
  let keydownEvents: Subject<KeyboardEvent>;
  let materialRef: any;
  let matDialog: jasmine.SpyObj<MatDialog>;
  let blockScrollStrategy: any;
  let repositionScrollStrategy: any;
  let service: WindowManagerDialogService;

  beforeEach(() => {
    closed = new Subject<any>();
    backdropClicks = new Subject<MouseEvent>();
    keydownEvents = new Subject<KeyboardEvent>();
    materialRef = {
      componentInstance: new TestDialogComponent(),
      componentRef: null,
      id: 'test-dialog',
      close: jasmine.createSpy('close').and.callFake((result?: any) => {
        closed.next(result);
        closed.complete();
      }),
      afterClosed: jasmine.createSpy('afterClosed').and.returnValue(closed),
      backdropClick: jasmine.createSpy('backdropClick').and.returnValue(backdropClicks),
      keydownEvents: jasmine.createSpy('keydownEvents').and.returnValue(keydownEvents),
      updatePosition: jasmine.createSpy('updatePosition').and.returnValue(null),
      updateSize: jasmine.createSpy('updateSize').and.returnValue(null),
      addPanelClass: jasmine.createSpy('addPanelClass').and.returnValue(null),
      removePanelClass: jasmine.createSpy('removePanelClass').and.returnValue(null),
    };
    matDialog = jasmine.createSpyObj<MatDialog>('MatDialog', ['open', 'closeAll']);
    matDialog.open.and.returnValue(materialRef);
    blockScrollStrategy = {};
    repositionScrollStrategy = {};
    const overlay = {
      scrollStrategies: {
        block: jasmine.createSpy('block').and.returnValue(blockScrollStrategy),
        reposition: jasmine.createSpy('reposition').and.returnValue(repositionScrollStrategy),
      },
    } as unknown as Overlay;

    service = new WindowManagerDialogService(matDialog, overlay);
  });

  it('maps the legacy dialog contract onto Material Dialog', () => {
    const context = { dialogHeader: 'Confirm', dialogMessage: 'Continue?' };

    const ref = service.open(TestDialogComponent, {
      autoFocus: true,
      closeOnBackdropClick: true,
      closeOnEsc: true,
      context,
      hasScroll: false,
    });

    const materialConfig = matDialog.open.calls.mostRecent().args[1];
    expect(materialConfig.data).toBe(context);
    expect(materialConfig.width).toBe('32rem');
    expect(materialConfig.maxWidth).toBe('calc(100vw - 2rem)');
    expect(materialConfig.maxHeight).toBe('calc(100dvh - 2rem)');
    expect(materialConfig.disableClose).toBeFalse();
    expect(materialConfig.panelClass).toContain('window-manager-dialog-panel');
    expect(materialConfig.scrollStrategy).toBe(blockScrollStrategy);
    expect(ref.componentInstance).toBe(materialRef.componentInstance);
  });

  it('supports independent backdrop and Escape close policies', () => {
    service.open(TestDialogComponent, {
      closeOnBackdropClick: true,
      closeOnEsc: false,
    });

    const materialConfig = matDialog.open.calls.mostRecent().args[1];
    expect(materialConfig.disableClose).toBeTrue();

    keydownEvents.next(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(materialRef.close).not.toHaveBeenCalled();

    backdropClicks.next(new MouseEvent('click'));
    expect(materialRef.close).toHaveBeenCalled();
  });

  it('sizes and positions a dialog within the application container', () => {
    const container = document.createElement('div');
    container.className = 'pageContainer';
    document.body.appendChild(container);
    spyOn(container, 'getBoundingClientRect').and.returnValue({
      x: 100,
      y: 50,
      top: 50,
      left: 100,
      right: 900,
      bottom: 650,
      width: 800,
      height: 600,
      toJSON: () => ({}),
    });
    spyOnProperty(window, 'innerWidth').and.returnValue(1200);
    spyOnProperty(window, 'innerHeight').and.returnValue(900);
    spyOn(window, 'requestAnimationFrame').and.callFake(callback => {
      callback(0);
      return 1;
    });
    spyOn(window, 'cancelAnimationFrame');

    service.open(TestDialogComponent, {
      bounds: {
        widthRatio: 0.5,
        heightRatio: 0.5,
      },
    });

    expect(materialRef.updateSize).toHaveBeenCalledWith('400px', '300px');
    expect(materialRef.updatePosition).toHaveBeenCalledWith({
      left: '300px',
      top: '300px',
    });

    materialRef.close();
    container.remove();
  });

  it('uses the compact height ratio for short viewports', () => {
    const container = document.createElement('div');
    container.className = 'pageContainer';
    document.body.appendChild(container);
    spyOn(container, 'getBoundingClientRect').and.returnValue({
      x: 100,
      y: 50,
      top: 50,
      left: 100,
      right: 900,
      bottom: 650,
      width: 800,
      height: 600,
      toJSON: () => ({}),
    });
    spyOnProperty(window, 'innerWidth').and.returnValue(1200);
    spyOnProperty(window, 'innerHeight').and.returnValue(700);
    spyOn(window, 'requestAnimationFrame').and.callFake(callback => {
      callback(0);
      return 1;
    });
    spyOn(window, 'cancelAnimationFrame');

    service.open(TestDialogComponent, {
      bounds: {
        widthRatio: 0.5,
        heightRatio: 0.5,
        mobileHeightRatio: 0.75,
        mobileHeightBreakpoint: 800,
      },
    });

    expect(materialRef.updateSize).toHaveBeenCalledWith('400px', '450px');

    materialRef.close();
    container.remove();
  });
});
