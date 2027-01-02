import {Inject, Injectable, Renderer2, RendererFactory2, DOCUMENT} from '@angular/core';

import {OverlayContainer} from '@angular/cdk/overlay';
import {GUIGlobal} from './GUIGlobal';

export enum WWR_THEME {
  DARK = 'wwr-theme-wwr-dark',
  LIGHT = 'wwr-theme-wwr-light'
}

@Injectable({
  providedIn: 'root'
})
export class ThemeSwitcher {

  themeReady: boolean;
  isLightThemeActive: boolean;

  private renderer: Renderer2;
  private body: Element;
  private generatorContainer: Element;
  private overlayContainer: Element;

  constructor(
    private readonly rendererFactory: RendererFactory2,
    private readonly global: GUIGlobal,
    private readonly overlayContainerService: OverlayContainer,
    @Inject(DOCUMENT) private readonly document: Document,
  ) {
    this.renderer = rendererFactory.createRenderer(null, null);
  }

  initTheme() {
    this.body = this.document.getElementsByTagName('body')[0];
    this.generatorContainer = this.document.querySelector('div#generator');
    this.overlayContainer = this.overlayContainerService.getContainerElement();

    const isWebsiteEmbed = !this.global.getGlobalVar('electronAvailable');
    const themeFromSettings = this.global.generator_settingsMap["theme"];

    // The website theme is declared on the embed container. Do not let a
    // cached GUI theme create nested light/dark theme classes that disagree
    // with the surrounding page. Electron retains its persisted theme.
    this.isLightThemeActive = isWebsiteEmbed
      ? this.generatorContainer.classList.contains(WWR_THEME.LIGHT)
      : themeFromSettings === 'wwr-light';

    // The website owns body-level styling. Theme classes are scoped to the
    // Angular island so the embed cannot restyle the surrounding page.
    if (!isWebsiteEmbed)
      this.removeAllThemes(this.body);
    this.removeAllThemes(this.generatorContainer);
    this.removeAllThemes(this.overlayContainer);

    const activeTheme = this.isLightThemeActive ? WWR_THEME.LIGHT : WWR_THEME.DARK;
    this.renderer.addClass(this.generatorContainer, activeTheme);
    this.renderer.addClass(this.overlayContainer, activeTheme);
    this.themeReady = true;

    // The containing website owns the selected theme, while the Electron
    // shell retains its existing runtime theme switcher.
    if (!isWebsiteEmbed) {
      this.global.globalEmitter.subscribe(eventObj => {
        if (eventObj?.name === 'theme_switch') {

          let theme = eventObj?.message;

          //Ensure the theme actually needs to switch
          if ((theme === 'wwr-light' && this.isLightThemeActive) || (theme === 'wwr-dark' && !this.isLightThemeActive))
            return;

          this.switchTheme();
        }
      });
    }
  }

  switchTheme() {

    if (!this.themeReady || !this.global.getGlobalVar('electronAvailable'))
      return;

    if (this.isLightThemeActive) {
      this.renderer.addClass(this.generatorContainer, WWR_THEME.DARK);
      this.renderer.removeClass(this.generatorContainer, WWR_THEME.LIGHT);
      this.renderer.addClass(this.overlayContainer, WWR_THEME.DARK);
      this.renderer.removeClass(this.overlayContainer, WWR_THEME.LIGHT);
      this.global.generator_settingsMap["theme"] = 'wwr-dark';
    } else {
      this.renderer.addClass(this.generatorContainer, WWR_THEME.LIGHT);
      this.renderer.removeClass(this.generatorContainer, WWR_THEME.DARK);
      this.renderer.addClass(this.overlayContainer, WWR_THEME.LIGHT);
      this.renderer.removeClass(this.overlayContainer, WWR_THEME.DARK);
      this.global.generator_settingsMap["theme"] = 'wwr-light';
    }

    this.isLightThemeActive = !this.isLightThemeActive;
    this.global.saveCurrentSettingsToFile();
  }

  private removeAllThemes(body: Element): void {
    body?.classList?.value
      ?.split(' ')
      .filter(c => c.startsWith('wwr-theme'))
      .forEach(c => this.renderer.removeClass(body, c));
  }
}
