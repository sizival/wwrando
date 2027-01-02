import { Component, OnInit, OnDestroy, ChangeDetectorRef, ViewChild, ElementRef, HostListener, ChangeDetectionStrategy } from '@angular/core';

import { OverlayContainer } from '@angular/cdk/overlay';

import { GUIGlobal } from '../../providers/GUIGlobal';
import { WindowManagerDialogService } from '../../windowing/window-manager-dialog.service';

import { GUITooltipComponent } from './guiTooltip/guiTooltip.component';
import { ProgressWindowComponent } from './progressWindow/progressWindow.component';
import { DialogWindowComponent } from './dialogWindow/dialogWindow.component';
import { ConfirmationWindowComponent } from './confirmationWindow/confirmationWindow.component';

@Component({
  selector: 'wwr-generator',
  templateUrl: './generator.component.html',
  styleUrls: ['./generator.component.scss'],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false
})
export class GeneratorComponent implements OnInit, OnDestroy {

  tooltipComponent = GUITooltipComponent;

  @ViewChild('refTabSet', { read: ElementRef }) tabSetNative: ElementRef<HTMLElement>;
  @ViewChild('settingsNavigation', { read: ElementRef }) settingsNavigationNative: ElementRef<HTMLElement>;
  @ViewChild('settingsNavigationToggle', { read: ElementRef }) settingsNavigationToggleNative: ElementRef<HTMLButtonElement>;
  activeTab: string = "";
  activeFooterTab: string = "";
  settingsLocked: boolean = false;
  mobileSettingsMenuOpen: boolean = false;

  // Match the single-column settings grid in generator.component.scss.
  private readonly singleColumnSettingsMedia = window.matchMedia('(max-width: 680px)');

  get singleColumnSettings(): boolean {
    return this.singleColumnSettingsMedia.matches;
  }


  //Busy Spinners
  generatorBusy: boolean = true;
  settingsBusy: boolean = false;
  settingsBusySaveOnly: boolean = true;
  settingsStringBusy: boolean = false;
  busyMessage: string = 'Please wait…';

  get busy(): boolean {
    return this.generatorBusy || this.settingsBusy || this.settingsStringBusy;
  }

  //Local (non persistent) Variables
  seedString: string = "";
  generateSeedButtonEnabled: boolean = true;
  inputOldValue: any = null; //Used to manage input field backup/restore

  //Static settings
  generateFromSeedTabTitle: string = "Generate New Seed";
  generateFromFileTabTitle: string = "Generate From Patch File";

  persistInCacheSetting: any = null;

  private readonly windowResizeHandler = () => this.onWindowResize();

  constructor(private overlayContainer: OverlayContainer, private cd: ChangeDetectorRef, public global: GUIGlobal, private dialogService: WindowManagerDialogService) {
  }

  ngOnInit() {

    if ((<any>window).apiTestMode) {
      console.log("Test mode is active!");
    }

    //Refresh/render GUI on startup if ready or wait until ready event is fired
    if (this.global.getGlobalVar("appReady")) {
      this.generatorReady();
    }
    else {

      let eventSub = this.global.globalEmitter.subscribe(eventObj => {

        if (eventObj.name == "init_finished") {
          this.generatorReady();

          eventSub.unsubscribe();
        }
      });
    }
    
    window.addEventListener('resize', this.windowResizeHandler);
  }

  ngOnDestroy() {
    window.removeEventListener('resize', this.windowResizeHandler);
  }

  @HostListener('document:click', ['$event'])
  closeMobileSettingsMenuFromOutside(event: MouseEvent): void {
    if (this.mobileSettingsMenuOpen &&
        this.settingsNavigationNative &&
        !this.settingsNavigationNative.nativeElement.contains(event.target as Node)) {
      this.mobileSettingsMenuOpen = false;
    }
  }

  @HostListener('document:keydown.escape')
  closeMobileSettingsMenu(): void {
    if (!this.mobileSettingsMenuOpen)
      return;

    this.mobileSettingsMenuOpen = false;
    this.settingsNavigationToggleNative.nativeElement.focus();
  }

  generatorReady() {
    this.generatorBusy = false;

    this.persistInCacheSetting = this.global.findSettingByName("Web.persist_in_cache");

    //Set active tab on boot
    this.activeTab = this.global.getGlobalVar('generatorSettingsArray')[0].text;

    //Set active footer tab on boot
    if (this.global.getGlobalVar('appType') == 'generator') {
      this.activeFooterTab = this.generateFromSeedTabTitle;
      this.global.generator_settingsMap["Web.generate_from_file"] = false;
    }
    else {
      this.activeFooterTab = this.generateFromFileTabTitle;
      this.global.generator_settingsMap["Web.generate_from_file"] = true;
    }

    let generateFromFileSetting = this.global.findSettingByName("Web.generate_from_file");
    if (generateFromFileSetting) {
      let currentValue = this.global.generator_settingsMap["Web.generate_from_file"];
      let currentOption = this.findOption(generateFromFileSetting.options, currentValue);
      
      if (currentOption && "controls_visibility_tab" in currentOption) {
        currentOption["controls_visibility_tab"].split(",").forEach(tab => {
          if (tab in this.global.generator_tabsVisibilityMap) {
            this.global.generator_tabsVisibilityMap[tab] = currentValue;
          }
        });
      }
      
      this.checkVisibility(currentValue, generateFromFileSetting, currentOption);
      setTimeout(() => this.selectFirstVisibleSettingsTab(), 0);
    }

    this.recheckAllSettings(); //All settings are default set to enabled, so at init time it only needs to potentially disable settings
    this.cd.markForCheck();
    this.cd.detectChanges();

    this.runEventListeners();

    //Electron only: Ensure settings string is up-to-date on app launch
    if (this.global.getGlobalVar('electronAvailable'))
      this.getSettingsString();
    else //Web only: Check if we should auto import settings/presets from a prior version
      this.checkAutoImportSettings();
  }

  runEventListeners() {

    //Subscribe to event listeners after initial rendering has concluded
    setTimeout(() => {
      
      // Note: We don't force recalculation on initial load anymore
      // The default behavior is now to assume unwrapped and only wrap when necessary

      // Global event subscriptions
      this.global.globalEmitter.subscribe(eventObj => {

        if (eventObj.name == "refresh_gui") {
          this.cd.markForCheck();
          this.cd.detectChanges();
        }
        else if (eventObj.name == "dialog_error") {

          this.dialogService.open(DialogWindowComponent, {
            autoFocus: true, closeOnBackdropClick: true, closeOnEsc: true, hasBackdrop: true, hasScroll: false, context: { dialogHeader: "Error", dialogMessage: eventObj.message }
          });
        }
      });

      //Manual/offline browser tests can call this after selecting each tab.
      (<any>window).wwrValidateSettingsDOM = () => this.validateRenderedSettingsDOM();

      if ((<any>window).apiTestMode)
        this.reportRenderedSettingsDOM();
      
    }, 100);
  }

  validateRenderedSettingsDOM() {
    let result: any = { ok: true, activeTab: this.activeTab, tabs: {}, errors: [] };
    let root = this.tabSetNative && this.tabSetNative.nativeElement;

    if (!root) {
      result.ok = false;
      result.errors.push("Settings tabset was not rendered");
      return result;
    }

    let renderedTabs = Array.from(root.querySelectorAll<HTMLElement>('[data-settings-tab-name]'));
    this.getTabList(false).forEach(tab => {
      let tabElement = renderedTabs.find(element => element.getAttribute('data-settings-tab-name') == tab.name);
      let expected = [];
      tab.sections.forEach(section => section.settings.forEach(setting => {
        if (this.isSettingRendered(setting)) {
          expected.push(setting.name);
        }
      }));

      let rendered = tabElement ? Array.from(tabElement.querySelectorAll<HTMLElement>('[data-setting-name]'))
        .map(element => element.getAttribute('data-setting-name')) : [];
      let missing = expected.filter(name => rendered.indexOf(name) < 0);
      let active = tab.text == this.activeTab;
      let visible = !!tabElement && tabElement.getBoundingClientRect().height > 0 &&
        getComputedStyle(tabElement).display != 'none';
      let hidden = [];
      let disabled = [];

      if (active && tabElement) {
        expected.forEach(name => {
          let settingElement = Array.from(tabElement.querySelectorAll<HTMLElement>('[data-setting-name]'))
            .find(element => element.getAttribute('data-setting-name') == name);
          if (!settingElement || settingElement.getBoundingClientRect().height <= 0 ||
              getComputedStyle(settingElement).display == 'none') {
            hidden.push(name);
            return;
          }

          if (this.global.generator_settingsVisibilityMap[name]) {
            let controls = Array.from(settingElement.querySelectorAll<HTMLElement>(
              'input,button,select,textarea,[role=switch],[role=combobox]'
            ));
            if (controls.length > 0 && controls.every((control: any) =>
                control.disabled || control.getAttribute('aria-disabled') == 'true')) {
              disabled.push(name);
            }
          }
        });
      }

      result.tabs[tab.name] = {
        expected: expected.length, rendered: rendered.length, missing, hidden, disabled, active, visible
      };

      if (missing.length > 0)
        result.errors.push(tab.text + " is missing settings: " + missing.join(", "));
      if (hidden.length > 0)
        result.errors.push(tab.text + " has hidden settings: " + hidden.join(", "));
      if (disabled.length > 0)
        result.errors.push(tab.text + " has unexpectedly disabled settings: " + disabled.join(", "));
      if (active && this.isSettingsTabAvailable(tab) && !visible)
        result.errors.push(tab.text + " is active but not visible");
    });

    result.ok = result.errors.length == 0;
    return result;
  }

  private reportRenderedSettingsDOM() {
    let result = this.validateRenderedSettingsDOM();
    if (!result.ok)
      console.error("WWR settings DOM validation failed", result);
    return result;
  }

  getTabList(footer: boolean) {
    let filteredTabList = [];

    this.global.getGlobalVar('generatorSettingsArray').forEach(tab => {

      if (!footer) {
        // Do not leave the merged patching/cosmetics tab in the DOM while in
        // seed mode. Visibility refreshes mutate navigation classes directly
        // for animations, which can otherwise expose this mode-gated tab.
        if (tab.name === "player_customization_tab" &&
            !this.isGenerateFromFileModeActive())
          return;

        if (!("footer" in tab) || !tab.footer)
          filteredTabList.push(tab);
      }
      else {
        if ("footer" in tab && tab.footer)
          filteredTabList.push(tab);
      }
    });

    return filteredTabList;
  }

  isSettingsTabAvailable(tab: any): boolean {
    if (!tab)
      return false;

    // This merged tab contains both patch-file controls and cosmetics, so its
    // availability is governed by the generation mode itself. A full settings
    // refresh (preset/permalink import) may otherwise re-enable its generic
    // visibility flag while the generator is still in seed mode.
    if (tab.name === "player_customization_tab" &&
        !this.isGenerateFromFileModeActive())
      return false;

    return !!this.global.generator_tabsVisibilityMap[tab.name];
  }

  isSettingsTabCollapsed(tab: any): boolean {
    if (!tab)
      return true;

    if (this.isSettingsTabAvailable(tab))
      return false;

    return tab.name === "player_customization_tab" ||
      tab.hide_when_disabled ||
      this.isGenerateFromFileModeActive();
  }

  isGenerateFromFileModeActive(): boolean {
    return this.activeFooterTab === this.generateFromFileTabTitle;
  }

  isSettingRendered(setting: any) {
    return !!setting && !setting.invisible && !setting.is_linked &&
      (this.global.generator_settingsVisibilityMap[setting.name] || !setting.hide_when_disabled);
  }

  getVisibleSections(tab: any) {
    if (!tab || !Array.isArray(tab.sections))
      return [];

    return tab.sections.filter(section =>
      section && Array.isArray(section.settings) && section.settings.some(setting => this.isSettingRendered(setting))
    );
  }

  selectSettingsTab(tab: any) {
    if (!this.isSettingsTabAvailable(tab))
      return;

    const restoreMenuFocus = this.mobileSettingsMenuOpen && window.innerWidth <= 650;
    this.activeTab = tab.text;
    this.mobileSettingsMenuOpen = false;
    this.cd.markForCheck();

    if (restoreMenuFocus)
      setTimeout(() => this.settingsNavigationToggleNative.nativeElement.focus(), 0);

    if ((<any>window).apiTestMode)
      setTimeout(() => this.reportRenderedSettingsDOM(), 0);
  }

  toggleMobileSettingsMenu(): void {
    this.mobileSettingsMenuOpen = !this.mobileSettingsMenuOpen;
  }

  updatePlayerModelColors(settingName: string, colors: Record<string, string>) {
    const current = this.global.generator_settingsMap[settingName];
    const merged = {
      ...(current && typeof current === 'object' && !Array.isArray(current) ? current : {}),
      ...colors,
    };
    if (JSON.stringify(current || {}) === JSON.stringify(merged))
      return;
    this.global.generator_settingsMap[settingName] = merged;
    this.afterSettingChange(true);
  }

  updatePlayerModelCasualClothes(casualClothes: boolean) {
    if (this.global.generator_settingsMap['player_in_casual_clothes'] === casualClothes)
      return;
    this.global.generator_settingsMap['player_in_casual_clothes'] = casualClothes;
    this.afterSettingChange();
  }

  generateSeed(fromPatchFile: boolean = false, webRaceSeed: boolean = false, goalHintsConfirmed: boolean = false) {

    this.generateSeedButtonEnabled = false;
    this.seedString = this.seedString.trim().replace(/[^a-zA-Z0-9_'%.-]/g, '').substring(0, 42);

    //console.log("fromPatchFile:", fromPatchFile);
    //console.log(this.global.generator_settingsMap);
    //console.log(this.global.generator_customColorMap);

    //Delay the generation if settings are currently locked to avoid race conditions.
    //Do this here so the goal hint confirmation dialog can be defined once for
    //Electron and Web
    if (this.global.getGlobalVar('electronAvailable')) {
      if (this.settingsLocked) {
        setTimeout(() => {
          this.generateSeed(fromPatchFile, webRaceSeed);
        }, 50);

        return;
      }
    }

    let goalErrorText = "The selected hint distribution includes the Goal hint type. This can drastically increase generation time for large multiworld seeds. Continue?";
    let noLogicErrorText = "You have selected No Logic. This can produce unbeatable seeds. Continue?";
    let goalDistros = this.global.getGlobalVar('generatorGoalDistros');

    if (!goalHintsConfirmed && goalDistros.indexOf(this.global.generator_settingsMap["hint_dist"]) > -1 && this.global.generator_settingsMap["world_count"] > 5) {
      this.dialogService.open(ConfirmationWindowComponent, {
        autoFocus: true, closeOnBackdropClick: false, closeOnEsc: false, hasBackdrop: true, hasScroll: false, context: { dialogHeader: "Goal Hint Warning", dialogMessage: goalErrorText }
      }).onClose.subscribe(confirmed => {
        //User acknowledged increased generation time for multiworld seeds with goal hints
        if (confirmed) {
          this.generateSeed(fromPatchFile, webRaceSeed, true);
        }
      });

      this.generateSeedButtonEnabled = true;
      this.cd.markForCheck();
      this.cd.detectChanges();

      return;
    }

    try {
      let noLogicConfirmed = localStorage.getItem("noLogicConfirmed");
      if ((!noLogicConfirmed || noLogicConfirmed == "false") && this.global.generator_settingsMap["logic_rules"] === "none") {
        this.dialogService.open(ConfirmationWindowComponent, {
          autoFocus: true, closeOnBackdropClick: false, closeOnEsc: false, hasBackdrop: true, hasScroll: false, context: { dialogHeader: "No Logic Warning", dialogMessage: noLogicErrorText }
        }).onClose.subscribe(confirmed => {
          //User acknowledged possible unbeatability of no logic seeds
          if (confirmed) {
            localStorage.setItem("noLogicConfirmed", JSON.stringify(true));
            this.generateSeed(fromPatchFile, webRaceSeed, goalHintsConfirmed);
          }
        });

        this.generateSeedButtonEnabled = true;
        this.cd.markForCheck();
        this.cd.detectChanges();

        return;
      }
    } catch (e) {
      //Browser doesn't allow localStorage access
    }

    if (this.global.getGlobalVar('electronAvailable')) { //Electron

      //Hack: Fix Generation Count being None occasionally
      if (!this.global.generator_settingsMap["count"] || this.global.generator_settingsMap["count"] < 1)
        this.global.generator_settingsMap["count"] = 1;

      //Error if no patch file was entered in fromPatchFile mode
      if (fromPatchFile && !this.global.generator_settingsMap['Web.patch_file']) {
        this.dialogService.open(DialogWindowComponent, {
          autoFocus: true, closeOnBackdropClick: true, closeOnEsc: true, hasBackdrop: true, hasScroll: false, context: { dialogHeader: "Error", dialogMessage: "You didn't enter a patch file!" }
        });

        this.generateSeedButtonEnabled = true;
        this.cd.markForCheck();
        this.cd.detectChanges();

        return;
      }

      //Hack: fromPatchFile forces generation count to 1 to avoid wrong count on progress window
      let generationCount = fromPatchFile ? 1 : this.global.generator_settingsMap["count"];

      let dialogRef = this.dialogService.open(ProgressWindowComponent, {
        autoFocus: true, closeOnBackdropClick: false, closeOnEsc: false, hasBackdrop: true, hasScroll: false, context: { dashboardRef: this, totalGenerationCount: generationCount }
      });

      this.global.generateSeedElectron(dialogRef && dialogRef.componentRef && dialogRef.componentRef.instance ? dialogRef.componentRef.instance : null, fromPatchFile, fromPatchFile == false && this.seedString.length > 0 ? this.seedString : "").then(res => {
        console.log('[Electron] Gen Success');

        this.generateSeedButtonEnabled = true;
        this.cd.markForCheck();
        this.cd.detectChanges();

        if (dialogRef && dialogRef.componentRef && dialogRef.componentRef.instance) {
          dialogRef.componentRef.instance.progressStatus = 1;
          dialogRef.componentRef.instance.progressPercentageCurrent = 100;
          dialogRef.componentRef.instance.progressPercentageTotal = 100;
          dialogRef.componentRef.instance.progressMessage = "Done. Enjoy.";
          dialogRef.componentRef.instance.progressErrorDetails = "";
          dialogRef.componentRef.instance.refreshLayout();
        }
      }).catch((err) => {
        console.log('[Electron] Gen Error');

        this.generateSeedButtonEnabled = true;
        this.cd.markForCheck();
        this.cd.detectChanges();

        if (dialogRef && dialogRef.componentRef && dialogRef.componentRef.instance) {
          dialogRef.componentRef.instance.progressStatus = -1;
          dialogRef.componentRef.instance.progressPercentageCurrent = 100;
          dialogRef.componentRef.instance.progressPercentageTotal = 100;
          dialogRef.componentRef.instance.progressMessage = err.short;
          dialogRef.componentRef.instance.progressErrorDetails = err.short === err.long ? "" : err.long;
          dialogRef.componentRef.instance.refreshLayout();
        }
      });
    }
    else { //Web

      this.global.generateSeedWeb(webRaceSeed, this.seedString.length > 0 ? this.seedString : "").then(seedID => {

        try {
          //Save last seed id in browser cache
          localStorage.setItem("lastSeed", seedID);

          //Save up to 10 seed ids in a sliding array in browser cache
          let seedHistory = localStorage.getItem("seedHistory");

          if (seedHistory == null || seedHistory.length < 1) { //First entry
            localStorage.setItem("seedHistory", JSON.stringify([seedID]));
          }
          else { //Update array (10 entries max)
            let seedHistoryArray = JSON.parse(seedHistory);

            if (seedHistoryArray && typeof (seedHistoryArray) == "object" && Array.isArray(seedHistoryArray)) {

              if (seedHistoryArray.length > 9) {
                seedHistoryArray.shift();
              }

              seedHistoryArray.push(seedID);
              localStorage.setItem("seedHistory", JSON.stringify(seedHistoryArray));
            }
          }
        } catch (e) {
          //Browser doesn't allow localStorage access
        }

        //Re-direct to seed (waiting) page
        let seedURL = (<any>window).location.protocol + "//" + (<any>window).location.host + "/seed/get?id=" + seedID;

        console.log('[Web] Success, will re-direct to:', seedURL);

        setTimeout(() => {
          (<any>window).location.href = seedURL;
        }, 250);

      }).catch((err) => {
        console.log('[Web] Gen Error:', err);

        if (err.status == 403) { //Rate Limited
          this.dialogService.open(DialogWindowComponent, {
            autoFocus: true, closeOnBackdropClick: true, closeOnEsc: true, hasBackdrop: true, hasScroll: false, context: { dialogHeader: "Error", dialogMessage: "You may only generate one seed per minute to prevent spam!" }
          });
        }
        else if (err.hasOwnProperty('error_rom_in_plando')) {

          this.dialogService.open(ConfirmationWindowComponent, {
            autoFocus: true, closeOnBackdropClick: true, closeOnEsc: true, hasBackdrop: true, hasScroll: false, context: { dialogHeader: "Your ROM doesn't belong here!", dialogMessage: err.error_rom_in_plando }
          }).onClose.subscribe(confirmed => {
            if (confirmed) {

              let userFileConfig = err.type;

              if (userFileConfig.enablerSetting)
                this.global.generator_settingsMap[userFileConfig.enablerSetting] = false;

              this.global.generator_settingsMap[userFileConfig.setting] = "";

              if (userFileConfig.enablerSetting) {
                let setting = this.global.findSettingByName(userFileConfig.enablerSetting);
                this.checkVisibility(false, setting, this.findOption(setting.options, false));
              }

              this.generateSeed(fromPatchFile, webRaceSeed);
            }
          });
        }
        else if (err.hasOwnProperty('error_spoiler_log_disabled')) {

          this.dialogService.open(ConfirmationWindowComponent, {
            autoFocus: true, closeOnBackdropClick: false, closeOnEsc: false, hasBackdrop: true, hasScroll: false, context: { dialogHeader: "Spoiler Log Warning", dialogMessage: err.error_spoiler_log_disabled }
          }).onClose.subscribe(confirmed => {

            //Enable spoiler log if user accepts and save changed setting
            if (confirmed) {
              this.global.generator_settingsMap["do_not_generate_spoiler_log"] = false;
              this.afterSettingChange();
            }

            this.generateSeed(fromPatchFile, webRaceSeed);
          });
        }
        else {
          this.dialogService.open(DialogWindowComponent, {
            autoFocus: true, closeOnBackdropClick: true, closeOnEsc: true, hasBackdrop: true, hasScroll: false, context: { dialogHeader: "Error", dialogMessage: err.error && typeof (err.error) == "string" ? err.error : err.message }
          });
        }

        this.generateSeedButtonEnabled = true;
        this.cd.markForCheck();
        this.cd.detectChanges();
      });
    }
  }

  async cancelGeneration() { //Electron only

    return await this.global.cancelGenerateSeedElectron();
  }

  patchROM() { //Web only

    this.generateSeedButtonEnabled = false;

    console.log("Patch ROM");

    this.global.patchROMWeb().then(() => {

      //No actual callback, just deactivate button for 1 second
      setTimeout(() => {
        this.generateSeedButtonEnabled = true;
        this.cd.markForCheck();
        this.cd.detectChanges();
      }, 1000);

    }).catch ((err) => {
      console.log('[Web] Patching Error:', err);

      if (err.hasOwnProperty('error_rom_in_plando')) {

        this.dialogService.open(ConfirmationWindowComponent, {
          autoFocus: true, closeOnBackdropClick: true, closeOnEsc: true, hasBackdrop: true, hasScroll: false, context: { dialogHeader: "Your ROM doesn't belong here!", dialogMessage: err.error_rom_in_plando }
        }).onClose.subscribe(confirmed => {
          if (confirmed) {

            if (err.type == "cosmetic_file") {
              this.global.generator_settingsMap["enable_cosmetic_file"] = false;
              this.global.generator_settingsMap["cosmetic_file"] = "";

              let setting = this.global.findSettingByName("enable_cosmetic_file");
              this.checkVisibility(false, setting, this.findOption(setting.options, false));
            }

            this.patchROM();
          }
        });
      }
      else {
        this.dialogService.open(DialogWindowComponent, {
          autoFocus: true, closeOnBackdropClick: true, closeOnEsc: true, hasBackdrop: true, hasScroll: false, context: { dialogHeader: "Error", dialogMessage: err.error && typeof (err.error) == "string" ? err.error : err.message }
        });
      }

      this.generateSeedButtonEnabled = true;
      this.cd.markForCheck();
      this.cd.detectChanges();
    });
  }

  copySettingsString() {

    this.global.copyToClipboard(this.global.generator_settingsMap["settings_string"]);
  }

  getSettingsString() {
    const isWeb = !this.global.getGlobalVar('electronAvailable');
    if (isWeb && this.busy)
      return;

    if (isWeb) {
      this.settingsStringBusy = true;
      this.busyMessage = 'Creating permalink…';
    }
    this.settingsLocked = true;

    return this.global.convertSettingsToString(this.seedString).then(res => {
      this.global.generator_settingsMap['settings_string'] = res;
      this.global.saveCurrentSettingsToFile();
    }).catch(err => {
      this.dialogService.open(DialogWindowComponent, {
        autoFocus: true, closeOnBackdropClick: true, closeOnEsc: true, hasBackdrop: true, hasScroll: false,
        context: { dialogHeader: 'Error', dialogMessage: err?.error || 'Could not create a permalink for these settings.' },
      });
    }).finally(() => {
      this.settingsLocked = false;
      this.settingsStringBusy = false;
      this.busyMessage = 'Please wait…';

      // Preserve the desktop queue of edits made while conversion was running.
      if (this.settingsBusy) {
        this.settingsBusy = false;
        const saveOnly = this.settingsBusySaveOnly;
        this.settingsBusySaveOnly = true;
        this.afterSettingChange(saveOnly);
      }
      this.cd.markForCheck();
      this.cd.detectChanges();
    });
  }

  importSettingsString() {
    if (this.busy)
      return;

    this.settingsStringBusy = true;
    this.busyMessage = 'Importing permalink…';

    return this.global.convertStringToSettings(this.global.generator_settingsMap['settings_string']).then(res => {
      const importedSettings: any = res;
      if (typeof importedSettings?.seed === 'string' && importedSettings.seed !== '%WebSettings%') {
        this.seedString = importedSettings.seed;
      }
      this.global.applySettingsObject(importedSettings);
      this.global.saveCurrentSettingsToFile();
      this.recheckAllSettings('', false, true);
    }).catch(() => {
      this.dialogService.open(DialogWindowComponent, {
        autoFocus: true, closeOnBackdropClick: true, closeOnEsc: true, hasBackdrop: true, hasScroll: false,
        context: { dialogHeader: 'Error', dialogMessage: 'The entered Permalink seems to be invalid!' },
      });
    }).finally(() => {
      this.settingsStringBusy = false;
      this.busyMessage = 'Please wait…';
      this.cd.markForCheck();
      this.cd.detectChanges();
    });
  }

  browseForFile(setting: any) { //Electron only

    this.global.browseForFile(setting.file_types).then(res => {
      this.global.generator_settingsMap[setting.name] = res;
      this.cd.markForCheck();
      this.afterSettingChange();
    }).catch(err => {
      console.log(err);
    });
  }

  browseForDirectory(setting: any) { //Electron only

    this.global.browseForDirectory().then(res => {
      this.global.generator_settingsMap[setting.name] = res;
      this.cd.markForCheck();
      this.afterSettingChange();
    }).catch(err => {
      console.log(err);
    });
  }

  getFileFromFileSystemEntry(entry) { //Web only
    return new Promise<any>(function (resolve, reject) {
      entry.file((file) => resolve(file), (error) => reject(error));
    });
  }

  readDirectoryWeb(directory, fileList: any[]) { //Web only

    var self = this;

    //Recursively read directories
    return new Promise<any>(function (resolve, reject) {

      let directoryReader = directory.createReader();

      directoryReader.readEntries(async function (entries) {

        for (let entry of entries) {

          if (entry.isDirectory) {

            try {
              await self.readDirectoryWeb(entry, fileList);
            }
            catch (error) {
              reject(error);
              return;
            }
          }
          else if (entry.isFile) {

            try {
              fileList.push(await self.getFileFromFileSystemEntry(entry));
            }
            catch (error) {
              reject(error);
              return;
            }
          }
        }

        resolve(null);

      }, (error) => reject(error));
    });
  }

  onDirectoryDragOverWeb(event, setting: any) { //Web only

    event.preventDefault();

    if (!event.dataTransfer)
      return;

    //Check setting is enabled first
    if (!this.global.generator_settingsVisibilityMap[setting.name])
      return;

    event.dataTransfer.dropEffect = 'link'; //Change cursor to link icon when in input area
  }

  async onDirectoryDropWeb(event, setting: any) { //Web only

    event.preventDefault();

    if (!event.dataTransfer)
      return;

    //Only proceed if we have at least one file in the drop
    if (!event.dataTransfer.files || event.dataTransfer.files.length < 1)
      return;

    //Check setting is enabled first
    if (!this.global.generator_settingsVisibilityMap[setting.name])
      return;

    let items = event.dataTransfer.items;
    let entries = [];

    //Collect entries
    for (let item of items) {
      let entry = item.webkitGetAsEntry();

      if (entry)
        entries.push(entry);
    }

    //Build file list
    let fileList = [];
    let mainFolders = [];
    let mainFiles = [];

    try {
      for (let entry of entries) {

        if (entry.isDirectory) {
          mainFolders.push(entry.name);
          await this.readDirectoryWeb(entry, fileList);
        }
        else if (entry.isFile) {
          mainFiles.push(entry.name);
          fileList.push(await this.getFileFromFileSystemEntry(entry));
        }
      }
    }
    catch (error) {

      this.dialogService.open(DialogWindowComponent, {
        autoFocus: true, closeOnBackdropClick: true, closeOnEsc: true, hasBackdrop: true, hasScroll: false, context: { dialogHeader: "Error", dialogMessage: error }
      });

      throw new Error(error);
    }

    //Create a sensible display name for any directory/file combination
    let nameParts = [];

    if (mainFolders.length > 0) {
      nameParts.push(mainFolders[0]);

      if (mainFolders.length > 1) {
        nameParts.push(`${mainFolders.length - 1} other folder${mainFolders.length > 2 ? "s" : ""}`);
      }
    }

    if (mainFiles.length > 0) {
      nameParts.push(mainFiles[0]);

      if (mainFiles.length > 1) {
        nameParts.push(`${mainFiles.length - 1} other file${mainFiles.length > 2 ? "s" : ""}`);
      }
    }

    let lastNamePart = nameParts.pop();
    let displayName: string;

    if (nameParts.length > 0)
      displayName = `${nameParts.join(", ")} and ${lastNamePart}`;
    else
      displayName = `${lastNamePart}`;

    //Set setting with display name and file list array
    this.global.generator_settingsMap[setting.name] = { name: displayName, fileList: fileList };
    this.cd.markForCheck();
    this.afterSettingChange(true);
  }

  onDirectorySelectedWeb(event, setting: any) { //Web only

    let dirPickerMode: boolean = this.global.getGlobalVar("webSupportDirectoryPicker");

    let fileList = event.currentTarget.files;

    if (!fileList || fileList.length < 1)
      return;

    let displayName: string;

    if (dirPickerMode) {
      displayName = fileList[0].webkitRelativePath.substr(0, fileList[0].webkitRelativePath.indexOf("/")); //Grab dropped folder name from first file path
    }
    else {
      //Create a sensible display name for any file combination
      let nameParts = [];

      nameParts.push(fileList[0].name);

      if (fileList.length > 1) {
        nameParts.push(`${fileList.length - 1} other file${fileList.length > 2 ? "s" : ""}`);
      }

      let lastNamePart = nameParts.pop();

      if (nameParts.length > 0)
        displayName = `${nameParts.join(", ")} and ${lastNamePart}`;
      else
        displayName = `${lastNamePart}`;
    }

    //Set setting
    this.global.generator_settingsMap[setting.name] = { name: displayName, fileList: fileList };
    this.cd.markForCheck();
    this.afterSettingChange(true);
  }

  browseForPatchFile() { //Electron only

    this.global.browseForFile([{ name: 'Patch File Archive', 'extensions': ['zpfz', 'zpf', 'patch'] }, { 'name': 'All Files', 'extensions': ['*'] }]).then(res => {
      this.global.generator_settingsMap['Web.patch_file'] = res;
      this.cd.markForCheck();
      this.afterSettingChange(true);
    }).catch(err => {
      console.log(err);
    });
  }

  changeFooterTabSelection(event) {

    let title = "";
    let value = false;

    if (event) {
      title = event.tabTitle;
      this.activeFooterTab = title;
    }
    else {
      title = this.activeFooterTab;
    }

    if (title === this.generateFromFileTabTitle) {
      value = true;
    }

    //Cache old visibility for later use to compute a change map
    let oldTabVisibility = { ...this.global.generator_tabsVisibilityMap };

    //Set new tab visibility
    this.global.generator_settingsMap['Web.generate_from_file'] = value;
    let setting = this.global.findSettingByName("Web.generate_from_file");
    this.checkVisibility(value, setting, this.findOption(setting.options, value));

    //Handle added/removed tabs gracefully
    let newTabVisibility = { ...this.global.generator_tabsVisibilityMap };
    let tabNameList = this.global.getGlobalVar('generatorSettingsArray').filter(tab => !tab.footer).map(tab => tab.name);
    this.manageTabVisibilityAnimation(tabNameList, this.computeTabVisibilityChangeData(oldTabVisibility, newTabVisibility));
    
  }

  computeTabVisibilityChangeData(oldList, newList) {

    let changeList = {};
    let fullList = {};
    let settingsObj = this.global.getGlobalVar("generatorSettingsObj");

    for (let tab of Object.keys(oldList)) {

      if (settingsObj[tab].hide_when_disabled) {

        if (oldList[tab] && !newList[tab])
          changeList[tab] = false;
        else if (!oldList[tab] && newList[tab])
          changeList[tab] = true;
      }

      if (!settingsObj[tab].footer)
        fullList[tab] = newList[tab];
    }

    return { currentVisibility: fullList, visibilityChangeList: changeList };
  }

  manageTabVisibilityAnimation(tabNameList, visibilityChangeData) {

    const { currentVisibility, visibilityChangeList } = visibilityChangeData;

    let addedInOrder = this.getVisibilityChangedTabsCondition("linear", 1, true, tabNameList, currentVisibility, visibilityChangeList);
    let removedInOrder = this.getVisibilityChangedTabsCondition("linear", 1, false, tabNameList, currentVisibility, visibilityChangeList);
    let tabHeaderBar = this.tabSetNative.nativeElement.querySelector(".tabset");
    let rawTabs = tabHeaderBar.querySelectorAll("li");

    if (typeof addedInOrder == "object" && "tabs" in addedInOrder) {

      for (var i=0; i< addedInOrder.tabs.length; i++) {
        let tabNameForAdd = addedInOrder.tabs[i];
        let tabIndex = tabNameList.findIndex(elem => elem == tabNameForAdd);
        if (tabIndex != -1 && rawTabs[tabIndex] && rawTabs[tabIndex].classList.contains("collapsed")) {
          rawTabs[tabIndex].classList.add("decollapsing");
          rawTabs[tabIndex].classList.remove("collapsed");

          setTimeout(() => {
            rawTabs[tabIndex].classList.remove("decollapsing");
          }, 900);
        }
      }
    }

    if (typeof removedInOrder == "object" && "tabs" in removedInOrder) {

      for (var i=0; i< removedInOrder.tabs.length; i++) {
        let tabNameForRemoval = removedInOrder.tabs[i];
        let tabIndex = tabNameList.findIndex(elem => elem == tabNameForRemoval);
        if (tabIndex != -1 && rawTabs[tabIndex]) {
          rawTabs[tabIndex].classList.add("collapsed");
        }
      }
    }
  }

  getVisibilityChangedTabsCondition(order, startIndex, becameVisible, tabNameList, currentVisibility, visibilityChangeList) {

    let data = { tabs: [], counter: 0 };

    switch (order) {

      case "linear": {

        for (let i = startIndex; startIndex < tabNameList.length; i++) {

          let tab = tabNameList[i];

          if (tab in visibilityChangeList && visibilityChangeList[tab] == becameVisible) {

            data.tabs.push(tab);
            data.counter++;
          }
          else if (currentVisibility[tab] == !becameVisible) {
            continue;
          }
          else {
            return data;
          }
        }

        return data;
      }
      default: {
        return 0;
      }
    }
  }

  findOption(options: any, optionName: any) {
    return options.find(option => { return option.name == optionName });
  }

  selectFirstVisibleSettingsTab() {
    let firstVisibleTab = this.global.getGlobalVar('generatorSettingsArray')
      .filter(tab => !tab.footer)
      .find(tab => this.isSettingsTabAvailable(tab));

    if (firstVisibleTab)
      this.selectSettingsTab(firstVisibleTab);
  }

  getVariableType(variable: any) {
    return typeof (variable);
  }

  getNextVisibleSetting(settings: any, startingIndex: number) {

    if (settings.length > startingIndex) {
      for (let i = startingIndex; i < settings.length; i++) {
        let setting = settings[i];

        if (this.isSettingRendered(setting))
          return setting;
      }
    }

    return null;
  }

  onWindowResize(): void {
    if (window.innerWidth > 650)
      this.mobileSettingsMenuOpen = false;
        
    // Trigger change detection to update the UI
    this.cd.detectChanges();
  }

  // Method to handle dialog resize (for Electron apps)
  onDialogResize(): void {
    // Trigger change detection to update the UI
    this.cd.detectChanges();
  }

  
  checkVisibility(newValue: any, setting: any, option: any = null, refColorPicker: HTMLInputElement = null, disableOnly: boolean = false, noValueChange: boolean = false) {

    if (!disableOnly && !noValueChange)
      this.afterSettingChange();

    //Array of settings that should have its visibility altered
    var targetSettings = [];

    if (setting["type"] === "Checkbutton" || setting["type"] === "Radiobutton" || setting["type"] === "Combobox" || setting["type"] === "SearchBox") {

      //Due to dictionaries having an inner type that differs from the actual type (aka Dictionary), we ensure the checking setting is actually of this main type before proceeding
      //Dictionaries are currently not supported in this function and so their inner types should not trigger visibility checks
      let actualSetting = this.global.findSettingByName(setting.name);

      if (actualSetting && actualSetting.type == setting.type) {

        let value = (typeof (newValue) == "object") && ("value" in newValue) ? newValue.value : newValue;

        //Open color picker if custom color is selected
        if (refColorPicker && value == "Custom Color") {

          if (this.global.generator_customColorMap[setting.name].length < 1)
            this.global.generator_customColorMap[setting.name] = "#ffffff";

          refColorPicker.click();
        }

        if (setting["type"] === "SearchBox") { //Special handling for type "SearchBox"

          let optionsSelected = value && typeof (value) == "object" && Array.isArray(value) && value.length > 0;

          //Identify the relevant options array
          let optionsToSearch = null;

          if (setting.linked_setting) {

            //Find correct options array based on linked setting value
            if (setting.linked_setting in this.global.generator_settingsMap) {
              optionsToSearch = setting.options[this.global.generator_settingsMap[setting.linked_setting]];

              if (!optionsToSearch)
                optionsToSearch = [];
            }
            else {
              optionsToSearch = []; //Invalid/missing linked setting, set empty array
            }
          }
          else {
            //Regular simple search
            optionsToSearch = setting.options;
          }

          //First build a complete list consisting of every option that hasn't been selected yet with a true value
          optionsToSearch.forEach(optionToAdd => {

            //Ensure option isn't selected before adding it
            if (optionsSelected) {
              let alreadySelected = value.find(selectedItem => selectedItem.name == optionToAdd.name);

              if (alreadySelected)
                return;
            }

            targetSettings.push({ target: optionToAdd, value: true });
          });

          //Push every selected option last with a false value
          if (optionsSelected) {
            value.forEach(selectedItem => {
              targetSettings.push({ target: selectedItem, value: false });
            });
          }
        }
        else { //Every other settings type

          //Build list of options
          setting.options.forEach(optionToAdd => {

            if (optionToAdd.name === option.name) //Add currently selected item last for priority
              return;

            targetSettings.push({ target: optionToAdd, value: optionToAdd.name != value });
          });

          targetSettings.push({ target: option, value: false }); //Selected setting uses false as it can disable settings now
        }
      }
    }

    //Handle activations/deactivations
    this.toggleVisibility(targetSettings, disableOnly, setting.name);
  }

  toggleVisibility(targetSettings: any, disableOnly: boolean, skipSetting: string = "") {

    var triggeredChange = false;

    targetSettings.forEach(setting => {

      let targetSetting = setting.target;
      let targetValue = setting.value;

      if (disableOnly && targetValue == true)
        return;

      if (this.executeVisibilityForSetting(targetSetting, targetValue))
        triggeredChange = true;
    });

    //Re-run function with every single setting to ensure integrity (nothing gets re-activated when it shouldn't)
    if (triggeredChange) {
      this.recheckAllSettings(skipSetting);
    }
  }

  executeVisibilityForSetting(targetSetting: any, targetValue: boolean) {

    let triggeredChange = false;

    if ("controls_visibility_tab" in targetSetting) {
      this.triggerTabVisibility(targetSetting, targetValue);
    }

    if ("controls_visibility_setting" in targetSetting) {
      triggeredChange = this.triggerSettingVisibility(targetSetting, targetValue, triggeredChange);
    }

    if ("controls_visibility_section" in targetSetting) {
      triggeredChange = this.triggerSectionVisibility(targetSetting, targetValue, triggeredChange);
    }

    return triggeredChange;
  }

  private triggerTabVisibility(targetSetting: any, targetValue: boolean) {
      //console.log(targetSetting, setting);

      targetSetting["controls_visibility_tab"].split(",").forEach(tab => {

        //Ignore tabs that don't exist in this specific app
        if (!(tab in this.global.generator_tabsVisibilityMap))
          return;

        this.global.generator_tabsVisibilityMap[tab] = targetValue;

        // Apply/remove collapsed class for animation
        let tabNameList = this.global.getGlobalVar('generatorSettingsArray').filter(tab => !tab.footer).map(tab => tab.name);
        let tabIndex = tabNameList.findIndex(elem => elem == tab);
        
        // Only apply animation if tabSetNative is available
        if (this.tabSetNative && this.tabSetNative.nativeElement) {
          let tabHeaderBar = this.tabSetNative.nativeElement.querySelector(".tabset");
          let rawTabs = tabHeaderBar.querySelectorAll("li");
          
          if (tabIndex != -1 && rawTabs[tabIndex]) {
            if (!targetValue) {
              // Hiding tab - add collapsed class (no animation on initial load)
              rawTabs[tabIndex].classList.add("collapsed");
            } else {
              // Showing tab - remove collapsed class and add decollapsing animation
              if (rawTabs[tabIndex].classList.contains("collapsed")) {
                rawTabs[tabIndex].classList.add("decollapsing");
                rawTabs[tabIndex].classList.remove("collapsed");
                
                setTimeout(() => {
                  rawTabs[tabIndex].classList.remove("decollapsing");
                }, 900);
              }
            }
          }
        }

             //Kick user out of active tab and go back to root if it gets disabled here
        if (!targetValue && this.global.getGlobalVar("generatorSettingsObj")) {

          if (this.activeTab == this.global.getGlobalVar("generatorSettingsObj")[tab].text) {
            //console.log("Kick user out of tab");
            this.selectFirstVisibleSettingsTab();
          }
        }
        
      });
    }

  private triggerSectionVisibility(targetSetting: any, targetValue: boolean, triggeredChange: boolean) {
      targetSetting["controls_visibility_section"].split(",").forEach(section => {

        let targetSection = null;

        //Find section
        for (let i = 0; i < this.global.getGlobalVar('generatorSettingsArray').length; i++) {
          let tab = this.global.getGlobalVar('generatorSettingsArray')[i];

          for (let n = 0; n < tab.sections.length; n++) {

            if (tab.sections[n].name === section) {
              targetSection = tab.sections[n];
              break;
            }
          }

          if (targetSection)
            break;
        }

        //Disable/Enable entire section
        if (targetSection) {

          targetSection.settings.forEach(setting => {

            //Ignore settings that don't exist in this specific app
            if (!(setting.name in this.global.generator_settingsVisibilityMap))
              return;

            let enabledChildren = false;

            //If a setting gets disabled, re-enable all the settings that this setting caused to deactivate. The later full check will fix any potential issues
            if (targetValue == false && this.global.generator_settingsVisibilityMap[setting.name] == true) {
              enabledChildren = this.clearDeactivationsOfSetting(setting);
            }

            if ((targetValue == true && this.global.generator_settingsVisibilityMap[setting.name] == false) || (enabledChildren)) //Only trigger change if a (sub) setting gets re-enabled
              triggeredChange = true;

            this.global.generator_settingsVisibilityMap[setting.name] = targetValue;
          });
        }
      });

      return triggeredChange;
    }

  private triggerSettingVisibility(targetSetting: any, targetValue: boolean, triggeredChange: boolean) {
      targetSetting["controls_visibility_setting"].split(",").forEach(setting => {

        //Ignore settings that don't exist in this specific app
        if (!(setting in this.global.generator_settingsVisibilityMap))
          return;

        let enabledChildren = false;

        if (targetValue == false && this.global.generator_settingsVisibilityMap[setting] == true) {
          enabledChildren = this.clearDeactivationsOfSetting(this.global.findSettingByName(setting));
        }

        if ((targetValue == true && this.global.generator_settingsVisibilityMap[setting] == false) || (enabledChildren)) //Only trigger change if a (sub) setting gets re-enabled
          triggeredChange = true;

        this.global.generator_settingsVisibilityMap[setting] = targetValue;
      });

    return triggeredChange;
  }

  clearDeactivationsOfSetting(setting: any) {

    let enabledChildren = false;

    if (setting["type"] === "Checkbutton" || setting["type"] === "Radiobutton" || setting["type"] === "Combobox" || setting["type"] === "SearchBox") {

      if (setting["type"] === "SearchBox") { //Special handling for type "SearchBox"

        //Get every option currently added to the list
        if (this.global.generator_settingsMap[setting.name] && this.global.generator_settingsMap[setting.name].length > 0) {
          this.global.generator_settingsMap[setting.name].forEach(selectedItem => {
            if (this.executeVisibilityForSetting(selectedItem, true))
              enabledChildren = true;
          });
        }
      }
      else { //Every other settings type
        //Get currently selected option
        let currentOption = this.findOption(setting.options, this.global.generator_settingsMap[setting.name]);

        if (currentOption) {
          if (this.executeVisibilityForSetting(currentOption, true))
            enabledChildren = true;
        }
      }
    }

    return enabledChildren;
  }

  recheckAllSettings(skipSetting: string = "", disableOnly: boolean = true, noValueChange: boolean = false) {

    if (!disableOnly) {
      const visibility = this.global.generator_settingsVisibilityMap;
      for (const name of Object.keys(visibility))
        visibility[name] = true;
    }

    // Presets and permalinks describe settings, not which generation workflow
    // is selected. Keep the invisible mode setting aligned with the footer UI
    // before recalculating dependent visibility.
    if ("Web.generate_from_file" in this.global.generator_settingsMap)
      this.global.generator_settingsMap["Web.generate_from_file"] = this.isGenerateFromFileModeActive();

    this.global.getGlobalVar('generatorSettingsArray').forEach(tab => tab.sections.forEach(section => section.settings.forEach(checkSetting => {

      if (skipSetting && checkSetting.name === skipSetting || !this.global.generator_settingsVisibilityMap[checkSetting.name]) //Disabled settings can not alter visibility anymore
        return;

      if (checkSetting["type"] === "Checkbutton" || checkSetting["type"] === "Radiobutton" || checkSetting["type"] === "Combobox" || checkSetting["type"] === "SearchBox") {

        if (checkSetting["type"] === "SearchBox") { //Special handling for type "SearchBox"
          //Call checkVisibility right away which will perform a full list check
          this.checkVisibility({ value: this.global.generator_settingsMap[checkSetting.name] }, checkSetting, null, null, disableOnly, noValueChange);
        }
        else { //Every other settings type

          let targetOption = checkSetting.options.find(option => {

            if (option.name === this.global.generator_settingsMap[checkSetting.name])
              return true;

            return false;
          });

          if (targetOption) {
            this.checkVisibility({ value: this.global.generator_settingsMap[checkSetting.name] }, checkSetting, targetOption, null, disableOnly, noValueChange);
          }
        }
      }
    })));
  }

  revertToPriorValue(settingName: string, forceChangeDetection: boolean, forcePriorValue: any = null, subSettingName: string = null) {

    let priorValue = forcePriorValue !== undefined ? forcePriorValue : subSettingName ? this.global.generator_settingsMap[settingName][subSettingName] : this.global.generator_settingsMap[settingName];

    setTimeout(() => {

      if (subSettingName)
        this.global.generator_settingsMap[settingName][subSettingName] = priorValue;
      else
        this.global.generator_settingsMap[settingName] = priorValue;

      if (forceChangeDetection)
        this.cd.markForCheck();
    }, 0);
  }

  inputFocusIn(settingName: string, subSettingName: string = null) {

    //Save current value on entering any input field
    if (subSettingName)
      this.inputOldValue = this.global.generator_settingsMap[settingName][subSettingName];
    else
      this.inputOldValue = this.global.generator_settingsMap[settingName];
  }

  inputFocusOut(settingName: string, saveOnly: boolean, forceNewValue: any = undefined, subSettingName: string = null) {

    let newValue = forceNewValue !== undefined ? forceNewValue : subSettingName ? this.global.generator_settingsMap[settingName][subSettingName] : this.global.generator_settingsMap[settingName];

    //Only update if the value actually changed
    if (newValue != this.inputOldValue) {
      setTimeout(() => {

        if (subSettingName)
          this.global.generator_settingsMap[settingName][subSettingName] = newValue;
        else
          this.global.generator_settingsMap[settingName] = newValue;

        this.afterSettingChange(saveOnly);
      }, 0);
    }
  }

  numberInputFocusOut(setting: object, forceAdjust: boolean, subSetting: object = null) {

    let newValue = subSetting ? this.global.generator_settingsMap[setting["name"]][subSetting["name"]] : this.global.generator_settingsMap[setting["name"]];
    let settingName = setting["name"];

    //Skip checks if null value with nullable allowed
    if (setting["nullable"] === true && (newValue === undefined || newValue === null || newValue === "")) {
      this.inputFocusOut(settingName, false, undefined, subSetting ? subSetting["name"] : null);
      return;
    }

    let oldValue = this.inputOldValue;

    //Make sure we don't push any null values when they are not valid 
    if (!setting["nullable"] && (oldValue === undefined || oldValue === null || oldValue === ""))
      oldValue = setting["min"];

    //Existence check
    if (!newValue || newValue.length == 0) {

      if (forceAdjust)
        this.revertToPriorValue(settingName, true, oldValue, subSetting ? subSetting["name"] : null);

      return;
    }

    //Number check
    if (setting["is_decimal"]) {

      //Decimals
      if (Number(parseFloat(newValue)) != newValue) {

        if (forceAdjust)
          this.revertToPriorValue(settingName, true, oldValue, subSetting ? subSetting["name"] : null);

        return;
      }
    }
    else {

      //Non decimals
      if (Number(parseInt(newValue)) != newValue) {

        if (forceAdjust)
          this.revertToPriorValue(settingName, true, oldValue, subSetting ? subSetting["name"] : null);

        return;
      }
    }

    //Min/Max check
    let settingMin: number = setting["min"];
    let settingMax: number = setting["max"];

    if (("min" in setting) && newValue < settingMin) {
      if (forceAdjust) {
        setTimeout(() => {

          if (subSetting)
            this.global.generator_settingsMap[setting["name"]][subSetting["name"]] = settingMin;
          else
            this.global.generator_settingsMap[setting["name"]] = settingMin;

          this.cd.markForCheck();
          this.afterSettingChange();
        }, 0);
      }
    }
    else if (("max" in setting) && newValue > settingMax) {
      if (forceAdjust) {
        setTimeout(() => {

          if (subSetting)
            this.global.generator_settingsMap[setting["name"]][subSetting["name"]] = settingMax;
          else
            this.global.generator_settingsMap[setting["name"]] = settingMax;

          this.cd.markForCheck();
          this.afterSettingChange();
        }, 0);
      }
    }
    else { //Update setting with new number value

      if (setting["is_decimal"]) {
        //Decimals
        this.inputFocusOut(settingName, false, parseFloat(newValue), subSetting ? subSetting["name"] : null);
      }
      else {
        //Non decimals
        this.inputFocusOut(settingName, false, parseInt(newValue), subSetting ? subSetting["name"] : null);
      }
    }
  }

  seedInputFocusIn() {
    //Save current seed on entering the input field
    this.inputOldValue = this.seedString;
  }

  seedInputFocusOut() {
    //Match WWR's seed rules: desktop-compatible characters and a 42-character maximum.
    this.seedString = this.seedString.trim().replace(/[^a-zA-Z0-9_'%.-]/g, '').substring(0, 42);
  }

  afterSettingChange(saveOnly: boolean = false) {
    if (this.global.getGlobalVar('electronAvailable')) { //Electron

      //Show waiting spinner if another settings action is currently running and delay the task
      if (this.settingsLocked) {
        this.settingsBusy = true;

        if (!saveOnly)
          this.settingsBusySaveOnly = false;

        this.cd.markForCheck();
        this.cd.detectChanges();
        return;
      }

      this.settingsLocked = true;

      setTimeout(() => {
        //console.log(this.global.generator_settingsMap);
        //console.log(this.global.generator_customColorMap);

        if (saveOnly) {
          this.global.saveCurrentSettingsToFile();

          this.settingsLocked = false;

          if (this.settingsBusy) { //Execute delayed task
            this.settingsBusy = false;
            this.afterSettingChange(this.settingsBusySaveOnly);
            this.settingsBusySaveOnly = true;
          }

          this.cd.markForCheck();
          this.cd.detectChanges();
        }
        else {
          this.getSettingsString();
        }
      }, 0);
    }
    else { //Web

      setTimeout(() => {

        //console.log(this.global.generator_settingsMap);
        //console.log(this.global.generator_customColorMap);

        this.global.saveCurrentSettingsToFile();

        this.settingsLocked = false;
        this.cd.markForCheck();
        this.cd.detectChanges();
      }, 0);
    }
  }

  checkAutoImportSettings() { //Web only

    let userSettings = null;
    let isGenerator = this.global.getGlobalVar("appType") == "generator";
    let storageSettingsKey = isGenerator ? "generatorSettings_" : "patcherSettings_";
    let currentVersion = this.global.getGlobalVar("webSourceVersion");
    let currentBranch = currentVersion.startsWith("dev") && currentVersion.includes("_") ? currentVersion.split("_")[0] : "master";

    try {
      userSettings = localStorage.getItem(storageSettingsKey + currentVersion);
    } catch (err) {
      console.error("Local storage not available");
      return;
    }

    if (!userSettings) {

      //Check if we have a prior version settings map and find the closest one from the same branch (master/dev are compatible with each other)
      if (localStorage.length) {

        let closestFoundVersion = "";

        for (let i = 0; i < localStorage.length; i++) {
          let key = localStorage.key(i);

          if (key && key.startsWith(storageSettingsKey)) {
            let version = key.replace(storageSettingsKey, "");
            let branch = version.startsWith("dev") && version.includes("_") ? version.split("_")[0] : "master";

            if ((branch === currentBranch) || (branch === "master" && currentBranch === "dev") || (branch === "dev" && currentBranch === "master")) {

              if (this.global.isVersionNewer(version, currentVersion) == false)
                if (!closestFoundVersion || this.global.isVersionNewer(version, closestFoundVersion))
                  closestFoundVersion = version;
            }
          }
        }

        if (closestFoundVersion) {

          //Import settings
          let importedSettings = JSON.parse(localStorage.getItem(storageSettingsKey + closestFoundVersion));

          this.global.applySettingsObject(importedSettings);

          //While presets and settings strings ignore the Web namespace, cached settings do include it
          //So we need to ensure we don't accidentally import a wrong active tab from a different appType
          if (this.global.getGlobalVar('appType') == 'generator') {
            this.global.generator_settingsMap["Web.generate_from_file"] = false;
          }
          else {
            this.global.generator_settingsMap["Web.generate_from_file"] = true;
          }

          this.recheckAllSettings("", false, true);

          console.log("Imported settings from prior version:", closestFoundVersion, importedSettings);

          //Import presets from the found version in generator mode (if present and current version has none)
          if (isGenerator) {

            let userPresets = localStorage.getItem("generatorPresets_" + currentVersion);

            if (!userPresets) {

              let importedPresets = localStorage.getItem("generatorPresets_" + closestFoundVersion);

              if (importedPresets && importedPresets.length > 0) {

                importedPresets = JSON.parse(importedPresets);

                //Only import user presets that don't exist yet globally
                Object.keys(importedPresets).forEach(presetName => {
                  if (!(presetName in this.global.generator_presets))
                    this.global.generator_presets[presetName] = { settings: importedPresets[presetName] };
                });

                this.global.saveCurrentPresetsToFile();

                console.log("Imported presets from prior version:", closestFoundVersion, importedPresets);
              }
            }
          }

          //Refresh GUI
          this.afterSettingChange();
        }
      }
    }
  }

  onPatchFileInputChange(event: any) {
    // Handle the input change and call the original afterSettingChange method
    this.afterSettingChange(true);
  }
}
