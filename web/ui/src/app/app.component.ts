import { Component, ViewContainerRef, ElementRef, ViewEncapsulation, Renderer2, Inject, ChangeDetectionStrategy, DOCUMENT } from '@angular/core';
import { PipeTransform, Pipe } from '@angular/core';
import { Router } from '@angular/router';
import { DomSanitizer } from '@angular/platform-browser';

import { GUIGlobal } from './providers/GUIGlobal';

import { WWR_THEME, ThemeSwitcher } from './providers/theme-switcher.service';

@Pipe({ name: 'bypassSecurity', standalone: false })
export class BypassSecurityPipe implements PipeTransform {
  constructor(private sanitizer: DomSanitizer) { }

  transform(url) {
    return this.sanitizer.bypassSecurityTrustResourceUrl(url);
  }
}

@Component({
  // keep ngx-app as name for websites backwards compatibility
  // eslint-disable-next-line @angular-eslint/component-selector
  selector: 'ngx-app',
  template: `
      <div id="generator" class="${WWR_THEME.DARK} wwr-generator-embed">
        <router-outlet></router-outlet>
      </div>
  `,
  // Style interference with the containing website is addressed by scoping
  // the application theme to the generator element.
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: false
})
export class AppComponent {

  constructor(public viewContainerRef: ViewContainerRef,
              private elm: ElementRef,
              private router: Router,
              private global: GUIGlobal,
              private readonly renderer: Renderer2,
              @Inject(DOCUMENT) private readonly document: Document,
              private readonly themeSwitcher: ThemeSwitcher,
  ) {
    this.global.globalEmitter.subscribe(eventObj => {
      if (eventObj?.name === 'init_finished') {
        this.themeSwitcher.initTheme();
        this.fixInitialization();
      }
    });

    // Route manually at the start to avoid URL changes in the browser. Wait
    // for the routed layout before loading settings: a preloaded web settings
    // map can emit init_finished immediately, and the routed workspace must
    // exist before overlay-bound settings are initialized.
    this.router.navigate(['/pages/generator'], { skipLocationChange: true }).then(() => {
      this.global.globalInit(this.elm.nativeElement.id);
    });
  }

  private fixInitialization() {
    const bootstrapSpinner = this.document.getElementById('wwr-global-spinner');
    if (bootstrapSpinner?.parentNode) {
      this.renderer.removeChild(bootstrapSpinner.parentNode, bootstrapSpinner);
    }

    const body = this.document.getElementsByTagName('body')[0];

    if (!body?.classList?.value?.includes('pace-done')) {
      const paceProgressTag = this.document.getElementsByClassName('pace-progress')[0];
      const initDestroyTimeOutPace = () => {
        let counter = 0;

        const refreshIntervalId = setInterval(() => {
          const progress = paceProgressTag.getAttribute("data-progress-text");

          if (["99%", "100%"].includes(progress)) {
            counter++;
          }

          if (counter > 50) {
            clearInterval(refreshIntervalId);
            this.finishPace();
          }
        }, 100);
      };
      initDestroyTimeOutPace.bind(this)();
    }
  }

  private finishPace(): void {
    const body = this.document.getElementsByTagName('body')[0];

    body?.classList?.value
      ?.split(' ')
      .filter(c => c.startsWith('pace'))
      .forEach(c => this.renderer.removeClass(body, c));

    this.renderer.addClass(body, 'pace-done');
  }
}
