import { Component, Inject, Input, ChangeDetectionStrategy } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';

@Component({
  // This is generic dialog content presented by the shared window manager.
  // eslint-disable-next-line @angular-eslint/component-selector
  selector: 'window-manager-dialog-window',
  template: `
    <window-manager-frame class="dialog-window" (closeRequested)="closeDialog()">
      <span windowManagerTitle>{{ dialogHeader }}</span>
      <div windowManagerContent>
        {{ dialogMessage }}
      </div>
      <div windowManagerActions class="footerButtonWrapper">
        <button mat-flat-button color="primary" (click)="closeDialog()">OK</button>
      </div>
    </window-manager-frame>
  `,
  styleUrls: ['./dialogWindow.scss'],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false
})
export class DialogWindowComponent {

  @Input() dialogHeader: string = "Info";
  @Input() dialogMessage: string = "Message";

  constructor(
    protected ref: MatDialogRef<DialogWindowComponent>,
    @Inject(MAT_DIALOG_DATA) data: { dialogHeader?: string; dialogMessage?: string },
  ) {
    this.dialogHeader = data?.dialogHeader ?? this.dialogHeader;
    this.dialogMessage = data?.dialogMessage ?? this.dialogMessage;
  }

  closeDialog() {
    this.ref.close();
  }
}
