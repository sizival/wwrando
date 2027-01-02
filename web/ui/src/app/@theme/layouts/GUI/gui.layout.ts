import { Component, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core';

import { GUIGlobal } from '../../../providers/GUIGlobal';

@Component({
  selector: 'wwr-gui-layout',
  styleUrls: ['./gui.layout.scss'],
  template: `
    <div class="wwr-layout" [ngClass]="{webLayout: !global.getGlobalVar('electronAvailable'), electronLayout: global.getGlobalVar('electronAvailable')}">
      @if (global.getGlobalVar('electronAvailable')) {
        <header class="wwr-layout-header">
          @if (platform !== 'darwin' || !isMaximized) {
            <div class="dragRegion"></div>
          }
          <wwr-header></wwr-header>
        </header>
      }

      <main class="main-content">
        <ng-content select="router-outlet"></ng-content>
      </main>

      @if (global.getGlobalVar('electronAvailable')) {
        <footer class="wwr-layout-footer">
          <wwr-footer></wwr-footer>
        </footer>
      }
    </div>
    `,
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false
})
export class GUILayoutComponent implements OnDestroy, OnInit {

  private alive = true;

  platform: string = (<any>window).apiPlatform;
  isMaximized: boolean = false

  constructor(public global: GUIGlobal) { }

  ngOnInit() {

    if (this.global.getGlobalVar('electronAvailable')) {

      this.global.isWindowMaximized().then(res => {
        this.isMaximized = res;
      }).catch((err) => {
        console.log(err);
      });

      this.global.globalEmitter.subscribe(eventObj => {

        if (eventObj.name == "window_maximized") {
          this.isMaximized = true;
        }
        else if (eventObj.name == "window_unmaximized") {
          this.isMaximized = false;
        }
      });
    }
  }

  ngOnDestroy() {
    this.alive = false;
  }
}
