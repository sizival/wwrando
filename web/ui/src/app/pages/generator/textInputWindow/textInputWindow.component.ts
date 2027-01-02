import { Component, Inject, Input, ChangeDetectionStrategy } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';

@Component({
  selector: 'wwr-text-input-window',
  template: `
    <form (ngSubmit)="confirmDialog()">
      <window-manager-frame class="textInput-window" (closeRequested)="cancelDialog()">
        <span windowManagerTitle>{{ dialogHeader }}</span>
        <div windowManagerContent>
          <label class="window-manager-input-label" for="dialog-input">{{ dialogMessage }}</label>
          <input id="dialog-input" class="textInput" type="text" maxlength="100" matInput
                 name="dialogInput" autocomplete="off" cdkFocusInitial [(ngModel)]="inputText">
        </div>
        <div windowManagerActions>
          <button type="button" mat-stroked-button (click)="cancelDialog()">Cancel</button>
          <button type="submit" mat-flat-button [disabled]="!inputText.trim()">{{ confirmText }}</button>
        </div>
      </window-manager-frame>
    </form>
  `,
  styleUrls: ['./textInputWindow.scss'],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false
})
export class TextInputWindowComponent {

  @Input() dialogHeader: string = "Info";
  @Input() dialogMessage: string = "Message";
  @Input() inputText: string = "";
  @Input() confirmText: string = "OK";

  constructor(
    protected ref: MatDialogRef<TextInputWindowComponent>,
    @Inject(MAT_DIALOG_DATA) data: {
      dialogHeader?: string;
      dialogMessage?: string;
      inputText?: string;
      confirmText?: string;
    },
  ) {
    this.dialogHeader = data?.dialogHeader ?? this.dialogHeader;
    this.dialogMessage = data?.dialogMessage ?? this.dialogMessage;
    this.inputText = data?.inputText ?? this.inputText;
    this.confirmText = data?.confirmText ?? this.confirmText;
  }

  confirmDialog() {
    if (this.inputText.trim())
      this.ref.close(this.inputText.trim());
  }

  cancelDialog() {
    this.ref.close(null);
  }
}
