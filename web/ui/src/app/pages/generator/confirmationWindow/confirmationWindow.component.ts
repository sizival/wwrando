import { Component, Inject, Input, ChangeDetectionStrategy } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';

@Component({
  selector: 'wwr-confirmation-window',
  template: `
    <window-manager-frame class="confirmation-window" (closeRequested)="closeDialogNo()">
      <span windowManagerTitle>{{ dialogHeader }}</span>
      <div windowManagerContent>
        {{ dialogMessage }}
      </div>
      <div windowManagerActions class="footerButtonWrapper">
        <button mat-stroked-button (click)="closeDialogNo()">No</button>
        <button mat-flat-button color="primary" (click)="closeDialogYes()">Yes</button>
      </div>
    </window-manager-frame>
  `,
  styleUrls: ['./confirmationWindow.scss'],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false
})
export class ConfirmationWindowComponent {

  @Input() dialogHeader: string = "Confirm";
  @Input() dialogMessage: string = "Are you sure?";

  constructor(
    protected ref: MatDialogRef<ConfirmationWindowComponent>,
    @Inject(MAT_DIALOG_DATA) data: { dialogHeader?: string; dialogMessage?: string },
  ) {
    this.dialogHeader = data?.dialogHeader ?? this.dialogHeader;
    this.dialogMessage = data?.dialogMessage ?? this.dialogMessage;
  }

  closeDialogYes() {
    this.ref.close(true);
  }

  closeDialogNo() {
    this.ref.close(false);
  }
}
