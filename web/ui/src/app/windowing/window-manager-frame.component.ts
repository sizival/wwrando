import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output } from '@angular/core';

@Component({
  // This shared window-manager primitive deliberately has no game-specific prefix.
  // eslint-disable-next-line @angular-eslint/component-selector
  selector: 'window-manager-frame',
  template: `
    <section class="window-manager-frame">
      <header class="window-manager-header">
        <h2 class="window-manager-title" mat-dialog-title>
          <ng-content select="[windowManagerTitle]"></ng-content>
        </h2>
        <button
          type="button"
          class="window-manager-close"
          aria-label="Close window"
          [disabled]="closeDisabled"
          (click)="closeRequested.emit()"
        >
          &times;
        </button>
      </header>

      <div class="window-manager-content">
        <ng-content select="[windowManagerContent]"></ng-content>
      </div>

      <footer class="window-manager-actions">
        <ng-content select="[windowManagerActions]"></ng-content>
      </footer>
    </section>
  `,
  styleUrls: ['./window-manager-frame.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: false,
})
export class WindowManagerFrameComponent {
  @Input() closeDisabled = false;
  @Output() closeRequested = new EventEmitter<void>();
}
