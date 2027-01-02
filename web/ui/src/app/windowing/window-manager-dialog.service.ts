import { ComponentRef, Injectable } from '@angular/core';
import { Overlay } from '@angular/cdk/overlay';
import { ComponentType } from '@angular/cdk/portal';
import {
  DialogPosition,
  MatDialog,
  MatDialogConfig,
  MatDialogRef,
} from '@angular/material/dialog';
import { Observable, filter, takeUntil } from 'rxjs';

export interface WindowManagerDialogConfig<D = any>
  extends Omit<MatDialogConfig<D>, 'data' | 'disableClose'> {
  context?: D;
  closeOnBackdropClick?: boolean;
  closeOnEsc?: boolean;
  hasScroll?: boolean;
  bounds?: WindowManagerDialogBounds;
}

export interface WindowManagerDialogBounds {
  containerSelectors?: string[];
  widthRatio: number;
  heightRatio: number;
  mobileWidthRatio?: number;
  mobileHeightRatio?: number;
  mobileWidthBreakpoint?: number;
  mobileHeightBreakpoint?: number;
  maxViewportHeightRatio?: number;
  verticalOffset?: number;
  verticalOffsetMinWidth?: number;
}

/**
 * Window-manager-owned reference to an open dialog.
 *
 * Keeping this adapter small prevents callers from depending on a specific UI
 * library while retaining the result and live-component APIs used by the GUI.
 */
export class WindowManagerDialogRef<T, R = any> {
  readonly onClose: Observable<R | undefined>;

  constructor(private readonly ref: MatDialogRef<T, R>) {
    this.onClose = ref.afterClosed();
  }

  get componentRef(): ComponentRef<T> | null {
    return this.ref.componentRef;
  }

  get componentInstance(): T {
    return this.ref.componentInstance;
  }

  get id(): string {
    return this.ref.id;
  }

  close(result?: R): void {
    this.ref.close(result);
  }

  updatePosition(position?: DialogPosition): this {
    this.ref.updatePosition(position);
    return this;
  }

  updateSize(width?: string, height?: string): this {
    this.ref.updateSize(width, height);
    return this;
  }

  addPanelClass(classes: string | string[]): this {
    this.ref.addPanelClass(classes);
    return this;
  }

  removePanelClass(classes: string | string[]): this {
    this.ref.removePanelClass(classes);
    return this;
  }
}

@Injectable({ providedIn: 'root' })
export class WindowManagerDialogService {
  constructor(
    private readonly dialog: MatDialog,
    private readonly overlay: Overlay,
  ) {}

  open<T, D = any, R = any>(
    component: ComponentType<T>,
    config: WindowManagerDialogConfig<D> = {},
  ): WindowManagerDialogRef<T, R> {
    const {
      bounds,
      closeOnBackdropClick = true,
      closeOnEsc = true,
      context,
      hasScroll = false,
      ...dialogConfig
    } = config;
    const needsIndependentCloseHandling =
      closeOnBackdropClick !== closeOnEsc || !closeOnBackdropClick;
    const panelClass = this.withDefaultPanelClass(config.panelClass);

    const materialConfig: MatDialogConfig<D> = {
      ...dialogConfig,
      data: context,
      panelClass,
      disableClose: needsIndependentCloseHandling,
      width: config.width ?? (bounds ? undefined : '32rem'),
      maxWidth: config.maxWidth ?? (bounds ? '100vw' : 'calc(100vw - 2rem)'),
      maxHeight: config.maxHeight ?? 'calc(100dvh - 2rem)',
      restoreFocus: config.restoreFocus ?? true,
      scrollStrategy: config.scrollStrategy
        ?? (hasScroll
          ? this.overlay.scrollStrategies.reposition()
          : this.overlay.scrollStrategies.block()),
    };

    const materialRef = this.dialog.open<T, D, R>(component, materialConfig);
    const dialogRef = new WindowManagerDialogRef(materialRef);

    if (needsIndependentCloseHandling) {
      const closed = materialRef.afterClosed();

      if (closeOnBackdropClick) {
        materialRef.backdropClick()
          .pipe(takeUntil(closed))
          .subscribe(() => materialRef.close());
      }

      if (closeOnEsc) {
        materialRef.keydownEvents()
          .pipe(
            filter(event => event.key === 'Escape'),
            takeUntil(closed),
          )
          .subscribe(() => materialRef.close());
      }
    }

    if (bounds) {
      this.bindToBounds(dialogRef, bounds);
    }

    return dialogRef;
  }

  closeAll(): void {
    this.dialog.closeAll();
  }

  private bindToBounds<T, R>(
    dialogRef: WindowManagerDialogRef<T, R>,
    bounds: WindowManagerDialogBounds,
  ): void {
    const update = () => this.updateBounds(dialogRef, bounds);
    const initialUpdate = window.requestAnimationFrame(update);

    window.addEventListener('resize', update);
    dialogRef.onClose.subscribe(() => {
      window.cancelAnimationFrame(initialUpdate);
      window.removeEventListener('resize', update);
    });
  }

  private updateBounds<T, R>(
    dialogRef: WindowManagerDialogRef<T, R>,
    bounds: WindowManagerDialogBounds,
  ): void {
    const container = this.findBoundsContainer(bounds.containerSelectors);
    const containerRect = container.getBoundingClientRect();
    const mobileWidthBreakpoint = bounds.mobileWidthBreakpoint ?? 750;
    const mobileHeightBreakpoint = bounds.mobileHeightBreakpoint ?? 800;
    const widthRatio = window.innerWidth < mobileWidthBreakpoint
      ? bounds.mobileWidthRatio ?? 0.99
      : bounds.widthRatio;
    const heightRatio = window.innerHeight <= mobileHeightBreakpoint
      ? bounds.mobileHeightRatio ?? bounds.heightRatio
      : bounds.heightRatio;
    const maxViewportHeightRatio = bounds.maxViewportHeightRatio ?? 0.9;
    const targetWidth = Math.min(
      containerRect.width * widthRatio,
      window.innerWidth * 0.99,
    );
    const targetHeight = Math.min(
      containerRect.height * heightRatio,
      window.innerHeight * maxViewportHeightRatio,
    );
    const centerX = containerRect.left + containerRect.width / 2;
    const offsetApplies = window.innerWidth >= (bounds.verticalOffsetMinWidth ?? 0);
    const centerY = window.innerHeight / 2
      + (offsetApplies ? bounds.verticalOffset ?? 0 : 0);
    const left = Math.max(
      0,
      Math.min(centerX - targetWidth / 2, window.innerWidth - targetWidth),
    );
    const top = Math.max(
      0,
      Math.min(centerY - targetHeight / 2, window.innerHeight - targetHeight),
    );

    dialogRef
      .updateSize(`${targetWidth}px`, `${targetHeight}px`)
      .updatePosition({ left: `${left}px`, top: `${top}px` });
  }

  private findBoundsContainer(selectors?: string[]): HTMLElement {
    const candidates = selectors ?? ['.pageContainer', '#generator'];

    for (const selector of candidates) {
      const candidate = document.querySelector(selector);
      if (candidate instanceof HTMLElement) {
        return candidate;
      }
    }

    return document.documentElement;
  }

  private withDefaultPanelClass(
    panelClass?: string | string[],
  ): string[] {
    if (!panelClass) {
      return ['window-manager-dialog-panel'];
    }

    return [
      'window-manager-dialog-panel',
      ...(Array.isArray(panelClass) ? panelClass : [panelClass]),
    ];
  }
}
