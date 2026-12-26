import { Component, Input, ChangeDetectionStrategy } from '@angular/core';

@Component({
  selector: 'wwr-gui-tooltip',
  template: `
    <div class="popover-card" [innerHTML]="tooltip"></div>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false
})
export class GUITooltipComponent {

  @Input()
  tooltip: string = '';

}
