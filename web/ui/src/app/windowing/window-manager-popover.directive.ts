import {
  Component,
  ComponentRef,
  Directive,
  ElementRef,
  HostBinding,
  HostListener,
  Input,
  OnChanges,
  OnDestroy,
  Optional,
  Self,
  ChangeDetectionStrategy
} from '@angular/core';
import {
  ConnectedPosition,
  FlexibleConnectedPositionStrategy,
  Overlay,
  OverlayRef,
} from '@angular/cdk/overlay';
import { ComponentPortal } from '@angular/cdk/portal';
import { MatSelect } from '@angular/material/select';
import { Subscription } from 'rxjs';

@Component({
  // This shared window-manager primitive deliberately has no game-specific prefix.
  // eslint-disable-next-line @angular-eslint/component-selector
  selector: 'window-manager-popover-panel',
  template: '<div class="window-manager-popover-content" [innerHTML]="html"></div>',
  styles: [`
    :host {
      display: block;
      max-width: min(360px, calc(100vw - 32px));
      max-height: calc(100vh - 32px);
      overflow: auto;
      box-sizing: border-box;
      border: 2px solid var(--window-manager-popover-border, #0e2035);
      border-radius: 6px;
      background: var(--window-manager-popover-background, #223f61);
      color: var(--window-manager-popover-foreground, #dbe7ee);
      box-shadow: 0 6px 18px rgb(0 0 0 / 35%);
      pointer-events: none;
      visibility: hidden;
      opacity: 0;
      transition: opacity 80ms ease-out;
    }

    :host.is-positioned {
      visibility: visible;
      opacity: 1;
    }

    .window-manager-popover-content {
      padding: 10px 12px;
      font: 400 13px/1.35 Roboto, "Helvetica Neue", sans-serif;
      overflow-wrap: anywhere;
    }
  `],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
})
export class WindowManagerPopoverPanelComponent {
  html = '';
  @HostBinding('class.is-positioned') positioned = false;
}

/**
 * Project-owned rich HTML popover backed by the Angular CDK overlay.
 *
 * The application owns this API so generated settings templates do not need
 * to depend on a component library's popover contract.
 */
@Directive({
  selector: '[windowManagerPopover]',
  exportAs: 'windowManagerPopover',
  standalone: false,
})
export class WindowManagerPopoverDirective implements OnChanges, OnDestroy {
  @Input('windowManagerPopover') content: unknown;
  @Input() windowManagerPopoverContext: { tooltip?: unknown } | null = null;
  @Input() windowManagerPopoverTrigger = 'click';
  @Input() windowManagerPopoverPlacement = 'top';
  @Input() windowManagerPopoverAdjustment: string | null = null;
  @Input() windowManagerPopoverOffset = 8;
  @Input() windowManagerPopoverShowDelay = 700;
  @Input() windowManagerPopoverAnchor: 'pointer' | 'host' = 'pointer';

  private overlayRef: OverlayRef | null = null;
  private positionStrategy: FlexibleConnectedPositionStrategy | null = null;
  private panelRef: ComponentRef<WindowManagerPopoverPanelComponent> | null = null;
  private outsidePointerSubscription: Subscription | null = null;
  private selectSubscription: Subscription | null = null;
  private showTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly elementRef: ElementRef<HTMLElement>,
    private readonly overlay: Overlay,
    @Optional() @Self() private readonly select: MatSelect | null = null,
  ) {
    // A select's backdrop and options can be rendered inside its host. Their
    // clicks bubble here too, so follow openedChange instead of toggling on click.
    this.selectSubscription = this.select?.openedChange.subscribe(open => {
      if (open && this.trigger === 'click') {
        this.show();
      } else {
        this.hide();
      }
    }) ?? null;
  }

  ngOnChanges(): void {
    if (!this.isHoverTrigger()) {
      this.cancelPendingHint();
      if (this.trigger === 'noop') this.hide();
    }
    if (this.panelRef) {
      this.panelRef.instance.html = this.resolveHtml();
      this.panelRef.changeDetectorRef.detectChanges();
      this.overlayRef?.updatePosition();
    }
  }

  ngOnDestroy(): void {
    this.cancelPendingHint();
    this.selectSubscription?.unsubscribe();
    this.outsidePointerSubscription?.unsubscribe();
    this.overlayRef?.dispose();
  }

  @HostListener('mouseenter')
  @HostListener('focusin')
  onHintStart(): void {
    if (this.isHoverTrigger()) {
      if (this.showTimer !== null || this.overlayRef?.hasAttached()) return;
      this.showTimer = setTimeout(() => {
        this.showTimer = null;
        this.show();
      }, this.windowManagerPopoverShowDelay);
    }
  }

  @HostListener('mouseleave')
  @HostListener('focusout')
  onHintEnd(): void {
    if (this.isHoverTrigger()) {
      this.hide();
    }
  }

  @HostListener('click', ['$event'])
  onClick(event: MouseEvent): void {
    if (this.select || this.trigger !== 'click') {
      return;
    }

    event.stopPropagation();
    const pointerOrigin = event.detail === 0 || this.windowManagerPopoverAnchor === 'host'
      ? undefined
      : { x: event.clientX, y: event.clientY };
    this.overlayRef?.hasAttached() ? this.hide() : this.show(pointerOrigin);
  }

  show(origin?: { x: number; y: number }): void {
    const html = this.resolveHtml();
    if (!html) {
      return;
    }

    if (!this.overlayRef) {
      this.positionStrategy = this.createPositionStrategy(origin);
      this.overlayRef = this.overlay.create({
        positionStrategy: this.positionStrategy,
        scrollStrategy: this.overlay.scrollStrategies.reposition(),
        panelClass: 'window-manager-popover-overlay',
      });
      this.outsidePointerSubscription = this.overlayRef.outsidePointerEvents().subscribe(event => {
        if (!this.select && this.trigger === 'click' && !event.composedPath().includes(this.elementRef.nativeElement)) {
          this.hide();
        }
      });
    }
    else if (origin) {
      this.positionStrategy
        ?.setOrigin(origin)
        .withPositions(this.positionsFor(this.placement, origin));
    }

    if (!this.overlayRef.hasAttached()) {
      this.panelRef = this.overlayRef.attach(new ComponentPortal(WindowManagerPopoverPanelComponent));
    }

    this.panelRef.instance.html = html;
    this.panelRef.changeDetectorRef.detectChanges();
    // The portal initially attaches without its HTML, so its first position is
    // based on an effectively empty panel. Measure and position the populated
    // panel synchronously, before making it visible to the browser.
    this.overlayRef.updatePosition();
    this.panelRef.instance.positioned = true;
    this.panelRef.changeDetectorRef.detectChanges();
  }

  hide(): void {
    this.cancelPendingHint();
    this.overlayRef?.detach();
    this.panelRef = null;
  }

  @HostListener('keydown.escape')
  onEscape(): void {
    this.hide();
  }

  private cancelPendingHint(): void {
    if (this.showTimer !== null) {
      clearTimeout(this.showTimer);
      this.showTimer = null;
    }
  }

  private get trigger(): string {
    return this.windowManagerPopoverTrigger;
  }

  private get placement(): string {
    return this.windowManagerPopoverPlacement;
  }

  private isHoverTrigger(): boolean {
    return this.trigger === 'hint' || this.trigger === 'hover';
  }

  private resolveHtml(): string {
    const value = this.windowManagerPopoverContext?.tooltip ?? this.content;
    return typeof value === 'string' ? value : '';
  }

  private createPositionStrategy(origin?: { x: number; y: number }): FlexibleConnectedPositionStrategy {
    return this.overlay
      .position()
      .flexibleConnectedTo(origin || this.elementRef)
      .withPositions(this.positionsFor(this.placement, origin))
      .withFlexibleDimensions(true)
      .withPush(true)
      .withViewportMargin(16);
  }

  private positionsFor(placement: string, pointerOrigin?: { x: number; y: number }): ConnectedPosition[] {
    const offset = Number(this.windowManagerPopoverOffset) || 8;
    const above: ConnectedPosition = {
      originX: 'center', originY: 'top', overlayX: 'center', overlayY: 'bottom', offsetY: -offset,
    };
    const below: ConnectedPosition = {
      originX: 'center', originY: 'bottom', overlayX: 'center', overlayY: 'top', offsetY: offset,
    };
    const left: ConnectedPosition = {
      originX: 'start', originY: 'center', overlayX: 'end', overlayY: 'center', offsetX: -offset,
    };
    const right: ConnectedPosition = {
      originX: 'end', originY: 'center', overlayX: 'start', overlayY: 'center', offsetX: offset,
    };

    if (placement === 'top-end') {
      return [
        { ...above, originX: 'end', overlayX: 'end' },
        { ...below, originX: 'end', overlayX: 'end' },
      ];
    }

    // Click popovers are anchored to the pointer. Prefer the side facing the
    // viewport centre so wide controls do not send their help off the page.
    if (pointerOrigin && (placement.includes('right') || placement.includes('left') || placement.includes('start')))
      return pointerOrigin.x <= window.innerWidth / 2
        ? [right, left, above, below]
        : [left, right, above, below];
    if (placement.includes('right')) return [right, left, above, below];
    if (placement.includes('left') || placement.includes('start')) return [left, right, above, below];
    if (placement.includes('bottom')) return [below, above, right, left];
    return [above, below, right, left];
  }
}
