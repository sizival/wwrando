import { Component, Inject, Input, ChangeDetectionStrategy } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { GUIGlobal } from '../../../providers/GUIGlobal';

@Component({
  selector: 'wwr-error-details-window',
  template: `
    <window-manager-frame class="error-window" (closeRequested)="closeDialog()">
      <span windowManagerTitle class="errorHeader">
        Generation error
      </span>
      <div windowManagerContent class="errorBody">
        <p>Please copy and post the following details in the WWR Discord:</p>
        <textarea class="textAreaError" matInput readonly aria-label="Error details">{{ errorMessage }}</textarea>
      </div>
      <div windowManagerActions class="footerButtonWrapper">
        <button mat-stroked-button (click)="closeDialog()">OK</button>
        <button mat-flat-button color="primary" (click)="copyErrorMessage()">Copy</button>
      </div>
    </window-manager-frame>
  `,
  styleUrls: ['./errorDetailsWindow.scss'],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false
})
export class ErrorDetailsWindowComponent {

  @Input() errorMessage: string = "";

  constructor(
    protected ref: MatDialogRef<ErrorDetailsWindowComponent>,
    @Inject(MAT_DIALOG_DATA) data: { errorMessage?: string },
  ) {
    this.errorMessage = data?.errorMessage ?? this.errorMessage;
  }

  closeDialog() {
    this.ref.close();
  }

  copyErrorMessage() {
    navigator.clipboard.writeText(this.errorMessage);
  }
}
