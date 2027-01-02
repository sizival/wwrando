import { Component, Input, ChangeDetectorRef, Inject, ChangeDetectionStrategy } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { ErrorDetailsWindowComponent } from '../errorDetailsWindow/errorDetailsWindow.component';
import { WindowManagerDialogService } from '../../../windowing/window-manager-dialog.service';

@Component({
  selector: 'wwr-progress-window',
  template: `
    <window-manager-frame class="progress-window" [closeDisabled]="cancellationInProgress" (closeRequested)="cancelGeneration()">
      <span windowManagerTitle>Generating Seed</span>
      <div windowManagerContent>
        {{ progressMessage }}
        <p></p>
        {{ currentGenerationIndex }} / {{ totalGenerationCount }}:
        <div class="progress-bar-row">
          <mat-progress-bar
            mode="determinate"
            [value]="progressPercentageCurrent"
            [class.progress-success]="progressStatus === 1"
            [class.progress-error]="progressStatus < 0"
          ></mat-progress-bar>
          <span>{{ progressPercentageCurrent }}%</span>
        </div>
        <p></p>
        Total:
        <div class="progress-bar-row">
          <mat-progress-bar
            mode="determinate"
            [value]="progressPercentageTotal"
            [class.progress-success]="progressStatus === 1"
            [class.progress-error]="progressStatus < 0"
          ></mat-progress-bar>
          <span>{{ progressPercentageTotal }}%</span>
        </div>
      </div>
      @if (progressPercentageTotal === 100) {
        <div windowManagerActions class="footerButtonWrapper">
          <button mat-stroked-button [disabled]="cancellationInProgress" (click)="cancelGeneration()">OK</button>
          @if (progressErrorDetails.length > 0) {
            <button mat-flat-button color="warn" [disabled]="cancellationInProgress" (click)="showErrorDetails()">Details</button>
          }
        </div>
      }
    </window-manager-frame>
    `,
  styleUrls: ['./progressWindow.scss'],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false
})
export class ProgressWindowComponent {

  @Input() dashboardRef: any;
  @Input() totalGenerationCount: number = 0;

  currentGenerationIndex: number = 1;

  progressPercentageCurrent: number = 0;
  progressPercentageTotal: number = 0;

  progressStatus: number = 0;
  progressMessage: string = "Starting.";
  progressErrorDetails: string = "";

  cancellationInProgress: boolean = false;
  closed: boolean = false;

  constructor(
    protected ref: MatDialogRef<ProgressWindowComponent>,
    private cd: ChangeDetectorRef,
    private dialogService: WindowManagerDialogService,
    @Inject(MAT_DIALOG_DATA) data: {
      dashboardRef?: any;
      totalGenerationCount?: number;
    },
  ) {
    this.dashboardRef = data?.dashboardRef ?? this.dashboardRef;
    this.totalGenerationCount = data?.totalGenerationCount ?? this.totalGenerationCount;
  }

  refreshLayout() {

    if (this.closed)
      return;

    this.cd.markForCheck();
    this.cd.detectChanges();
  }

  cancelGeneration() {

    this.cancellationInProgress = true;

    if (this.progressStatus == 0) { //Cancel active generation first before closing progress window
      this.dashboardRef.cancelGeneration().then(() => {
        console.log("Generation was cancelled");
        this.closed = true;
        this.ref.close();
      }).catch((err) => {
        console.log("Couldn't cancel the generation, window stays open. Error:", err);
        this.cancellationInProgress = false;
      });
    }
    else {
      this.closed = true;
      this.ref.close();
    }
  }

  showErrorDetails() {
    this.cancelGeneration();
    this.dialogService.open(ErrorDetailsWindowComponent, {
      autoFocus: true, closeOnBackdropClick: true, closeOnEsc: true, hasBackdrop: true, hasScroll: false, context: { errorMessage: this.progressErrorDetails }
    });
  }
}
