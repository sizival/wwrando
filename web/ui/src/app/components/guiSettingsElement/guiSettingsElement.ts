import { Component, OnInit, Input, ChangeDetectorRef, ChangeDetectionStrategy } from '@angular/core';
import { MatSelect } from '@angular/material/select';

import { WindowManagerDialogService } from '../../windowing/window-manager-dialog.service';

import { GUIGlobal } from '../../providers/GUIGlobal';

import { DialogWindowComponent } from '../../pages/generator/dialogWindow/dialogWindow.component';
import { ConfirmationWindowComponent } from '../../pages/generator/confirmationWindow/confirmationWindow.component';
import { TextInputWindowComponent } from '../../pages/generator/textInputWindow/textInputWindow.component';

//WWR only
import { WWRGuiDetailedConfigWindowComponent } from '../../components/wwr/guiDetailedConfigWindow/guiDetailedConfigWindow.component';
import { WWRItemSelectorWindowComponent } from '../../components/wwr/itemSelectorWindow/itemSelectorWindow.component';
import { CustomPlayerModelCacheService } from '../wwr/playerModelPreview/custom-player-model-cache.service';
import { PlayerModelPreviewService } from '../wwr/playerModelPreview/player-model-preview.service';

import { GeneratorComponent } from '../../pages/generator/generator.component';

@Component({
  selector: 'wwr-gui-settings-element',
  templateUrl: './guiSettingsElement.html',
  styleUrls: ['./guiSettingsElement.scss'],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false
})
export class GUISettingsElement implements OnInit {

  //External inputs
  @Input() app: GeneratorComponent = null;
  @Input() section: any = null;
  @Input() sectionSettings: any = null;
  @Input() setting: any = null;
  @Input() subSetting: any = null;
  @Input() tooltipComponent: any = null;

  //Extra overrides
  @Input() assignmentSettingsMap: any = null;
  @Input() assignmentSettingName: string = null;
  @Input() visibilitySettingsMap: any = null;

  @Input() settingDefault: any = null;
  @Input() settingText: string = null;
  @Input() settingTooltip: string = null;
  @Input() skipLabel: boolean = false;

  customModelBusy = false;
  customModelError = '';
  customModelFileName = '';

  private customModelOperation = 0;

  get dynamicSettingText(): string {
    if (this.setting && this.setting.type === 'Button') {
      switch (this.setting.name) {
        case 'Web.HintPriorities':
          return this.getHintPrioritiesButtonText();
        case 'Web.RandomStartingItemGroups':
          return this.getRandomStartingItemGroupsButtonText();
        default:
          return this.settingText;
      }
    }
    return this.settingText;
  }

  private getHintPrioritiesButtonText(): string {
    const overrideHintPriorities = this.assignmentSettingsMap?.['GameplaySettings.OverrideHintPriorities'] || [];
    const tierCount = Array.isArray(overrideHintPriorities) ? overrideHintPriorities.length : 0;
    if (tierCount === 0) return this.settingText;
    return `Customize Hint Priorities: ${tierCount} ${tierCount === 1 ? 'Sphere' : 'Spheres'}`;
  }

  private getRandomStartingItemGroupsButtonText(): string {
    const randomGroups = this.assignmentSettingsMap?.['GameplaySettings.RandomStartingItemGroups'] || [];
    if (!Array.isArray(randomGroups)) return this.settingText;
    
    const totalAmount = randomGroups.reduce((sum: number, group: any) => sum + (group?.Amount || 0), 0);
    const totalItems = randomGroups.reduce((sum: number, group: any) => sum + (Array.isArray(group?.Items) ? group.Items.length : 0), 0);
    if (totalAmount === 0) return this.settingText;
    return `Random Starting Item Pools: ${totalAmount} / ${totalItems}`;
  }


  // Preset button feedback states
  loadButtonText: string = "Load";
  private loadButtonTimeout: any = null;

  constructor(
    private cd: ChangeDetectorRef,
    public global: GUIGlobal,
    private dialogService: WindowManagerDialogService,
    private customModelCache: CustomPlayerModelCacheService,
    private playerModelPreview: PlayerModelPreviewService,
  ) {

  }

  ngOnInit() {
    if (this.setting?.type === 'CustomModel')
      void this.restoreCustomModel();
  }

  fileAccept(setting: any): string {
    if (!setting || !Array.isArray(setting.file_types))
      return "";
    let extensions: string[] = [];
    for (let fileType of setting.file_types) {
      if (!fileType || !Array.isArray(fileType.extensions))
        continue;
      for (let extension of fileType.extensions) {
        if (typeof extension === "string" && extension.length > 0)
          extensions.push(extension.startsWith(".") ? extension : "." + extension);
      }
    }
    return extensions.join(",");
  }

  customModelDisplayName(): string {
    return this.customModelFileName;
  }

  async selectCustomModel(source: unknown): Promise<void> {
    const file = this.customModelFile(source);
    if (!file)
      return;

    const operation = ++this.customModelOperation;
    this.customModelBusy = true;
    this.customModelError = '';
    this.cd.markForCheck();
    try {
      await this.playerModelPreview.loadCustomModel(file);
      const cacheKey = this.configuredCustomModelCacheKey();
      await this.customModelCache.save(cacheKey, file);
      if (operation !== this.customModelOperation)
        return;
      this.customModelFileName = file.name;
      this.assignmentSettingsMap[this.assignmentSettingName] = cacheKey;
      this.app.afterSettingChange(true);
    }
    catch (error) {
      if (operation === this.customModelOperation)
        this.customModelError = this.customModelErrorText(error, 'The custom model could not be loaded.');
    }
    finally {
      if (operation === this.customModelOperation) {
        this.customModelBusy = false;
        this.cd.markForCheck();
      }
    }
  }

  async clearCustomModel(): Promise<void> {
    const operation = ++this.customModelOperation;
    const cacheKey = this.configuredCustomModelCacheKey();
    this.customModelBusy = true;
    this.customModelError = '';
    this.cd.markForCheck();
    try {
      await this.customModelCache.remove(cacheKey);
      if (operation !== this.customModelOperation)
        return;
      this.assignmentSettingsMap[this.assignmentSettingName] = this.customModelDefault();
      this.customModelFileName = '';
      this.app.afterSettingChange(true);
    }
    catch (error) {
      if (operation === this.customModelOperation)
        this.customModelError = this.customModelErrorText(error, 'The cached custom model could not be cleared.');
    }
    finally {
      if (operation === this.customModelOperation) {
        this.customModelBusy = false;
        this.cd.markForCheck();
      }
    }
  }

  private async restoreCustomModel(): Promise<void> {
    const operation = ++this.customModelOperation;
    const cacheKey = this.configuredCustomModelCacheKey();
    this.customModelBusy = true;
    this.customModelError = '';
    this.cd.markForCheck();
    try {
      const file = await this.customModelCache.load(cacheKey);
      if (operation !== this.customModelOperation)
        return;
      if (!file) {
        this.assignmentSettingsMap[this.assignmentSettingName] = this.customModelDefault();
        this.customModelFileName = '';
        return;
      }
      await this.playerModelPreview.loadCustomModel(file);
      if (operation !== this.customModelOperation)
        return;
      this.customModelFileName = file.name;
      this.assignmentSettingsMap[this.assignmentSettingName] = cacheKey;
    }
    catch (error) {
      if (operation !== this.customModelOperation)
        return;
      this.assignmentSettingsMap[this.assignmentSettingName] = this.customModelDefault();
      this.customModelFileName = '';
      this.customModelError = this.customModelErrorText(error, 'The cached custom model could not be restored.');
    }
    finally {
      if (operation === this.customModelOperation) {
        this.customModelBusy = false;
        this.cd.markForCheck();
      }
    }
  }

  private configuredCustomModelCacheKey(): string {
    return typeof this.setting?.indexed_db_key === 'string' ? this.setting.indexed_db_key : '';
  }

  private customModelDefault(): string {
    return this.setting.default;
  }

  private customModelFile(source: unknown): File | null {
    if (source instanceof File)
      return source;
    return null;
  }

  private customModelErrorText(error: unknown, fallback: string): string {
    return error instanceof Error && error.message ? error.message : fallback;
  }

  getPresetArray() {
    if (typeof (this.global.generator_presets) == "object")
      return Object.keys(this.global.generator_presets);
    else
      return [];
  }

  loadPreset() {

    let targetPreset = this.global.generator_presets[this.global.generator_settingsMap["Web.presets"]];

    if (targetPreset) {
      if (("isNewPreset" in targetPreset) && targetPreset.isNewPreset == true) {
        this.dialogService.open(DialogWindowComponent, {
          autoFocus: true, closeOnBackdropClick: true, closeOnEsc: true, hasBackdrop: true, hasScroll: false, context: { dialogHeader: "Warning", dialogMessage: "You can not load this preset!" }
        });
      }
      else {

        if (("isDefaultPreset" in targetPreset) && targetPreset.isDefaultPreset == true) { //RESTORE DEFAULTS
          this.global.applyDefaultSettings();
        }
        else {
          this.global.applyDefaultSettings(); //Restore defaults first in case the user loads an old preset that misses settings
          this.global.applySettingsObject(this.global.generator_presets[this.global.generator_settingsMap["Web.presets"]].settings);
        }

        this.app.recheckAllSettings("", false, true);
        this.app.afterSettingChange();

        // Trigger a refresh_gui event to notify the parent component to update
        this.global.globalEmitter.emit({ name: "refresh_gui" });

        // Show success feedback on button
        this.showLoadSuccess();

        //console.log("Preset loaded");
      }
    }
  }

  private showLoadSuccess() {
    if (this.loadButtonTimeout) {
      clearTimeout(this.loadButtonTimeout);
    }

    this.loadButtonText = "Done!";
    this.cd.markForCheck();

    this.loadButtonTimeout = setTimeout(() => {
      this.loadButtonText = "Load";
      this.cd.markForCheck();
      this.cd.detectChanges();
    }, 1000);
  }

  savePreset(refPresetSelect: MatSelect) {

    let targetPreset = this.global.generator_presets[this.global.generator_settingsMap["Web.presets"]];

    if (targetPreset) {

      if ((("isNewPreset" in targetPreset) && targetPreset.isNewPreset == true)) { //NEW PRESET

        this.dialogService.open(TextInputWindowComponent, {
          autoFocus: true, closeOnBackdropClick: true, closeOnEsc: true, hasBackdrop: true, hasScroll: false, context: { dialogHeader: "Create new preset", dialogMessage: "Preset name", confirmText: "Create preset" }
        }).onClose.subscribe(name => {

          if (name && typeof (name) == "string" && name.trim().length > 0) {

            let trimmedName = name.trim();

            if (trimmedName in this.global.generator_presets) {
              this.dialogService.open(DialogWindowComponent, {
                autoFocus: true, closeOnBackdropClick: true, closeOnEsc: true, hasBackdrop: true, hasScroll: false, context: { dialogHeader: "Error", dialogMessage: "A preset with this name already exists! If you wish to overwrite an existing preset, please select it from the list and hit Save instead." }
              });
            }
            else {
              this.global.generator_presets[trimmedName] = { settings: this.global.createSettingsFileObject(false, true, !this.global.getGlobalVar('electronAvailable')) };
              this.global.generator_settingsMap["Web.presets"] = trimmedName;
              this.global.saveCurrentPresetsToFile();

              this.cd.markForCheck();
              this.cd.detectChanges();

              refPresetSelect.value = trimmedName;

              //console.log("Preset created");
            }
          }
        });
      }
      else if (("isDefaultPreset" in targetPreset) && targetPreset.isDefaultPreset == true) { //DEFAULT
        this.dialogService.open(DialogWindowComponent, {
          autoFocus: true, closeOnBackdropClick: true, closeOnEsc: true, hasBackdrop: true, hasScroll: false, context: { dialogHeader: "Warning", dialogMessage: "System presets can not be overwritten!" }
        });
      }
      else if (("isProtectedPreset" in targetPreset) && targetPreset.isProtectedPreset == true) { //BUILT IN
        this.dialogService.open(DialogWindowComponent, {
          autoFocus: true, closeOnBackdropClick: true, closeOnEsc: true, hasBackdrop: true, hasScroll: false, context: { dialogHeader: "Warning", dialogMessage: "Built in presets are protected and can not be overwritten!" }
        });
      }
      else { //USER PRESETS
        this.dialogService.open(ConfirmationWindowComponent, {
          autoFocus: true, closeOnBackdropClick: true, closeOnEsc: true, hasBackdrop: true, hasScroll: false, context: { dialogHeader: "Confirm?", dialogMessage: "Do you want to overwrite the preset '" + this.global.generator_settingsMap["Web.presets"] + "' ?" }
        }).onClose.subscribe(confirmed => {

          if (confirmed) {
            this.global.generator_presets[this.global.generator_settingsMap["Web.presets"]] = { settings: this.global.createSettingsFileObject(false, true, !this.global.getGlobalVar('electronAvailable')) };
            this.global.saveCurrentPresetsToFile();

            console.log("Preset overwritten");
          }
        });
      }
    }
  }

  deletePreset() {

    let targetPreset = this.global.generator_presets[this.global.generator_settingsMap["Web.presets"]];

    if (targetPreset) {
      if ((("isNewPreset" in targetPreset) && targetPreset.isNewPreset == true) || (("isDefaultPreset" in targetPreset) && targetPreset.isDefaultPreset == true)) {
        this.dialogService.open(DialogWindowComponent, {
          autoFocus: true, closeOnBackdropClick: true, closeOnEsc: true, hasBackdrop: true, hasScroll: false, context: { dialogHeader: "Warning", dialogMessage: "System presets can not be deleted!" }
        });
      }
      else if (("isProtectedPreset" in targetPreset) && targetPreset.isProtectedPreset == true) {
        this.dialogService.open(DialogWindowComponent, {
          autoFocus: true, closeOnBackdropClick: true, closeOnEsc: true, hasBackdrop: true, hasScroll: false, context: { dialogHeader: "Warning", dialogMessage: "Built in presets are protected and can not be deleted!" }
        });
      }
      else {
        this.dialogService.open(ConfirmationWindowComponent, {
          autoFocus: true, closeOnBackdropClick: true, closeOnEsc: true, hasBackdrop: true, hasScroll: false, context: { dialogHeader: "Confirm?", dialogMessage: "Do you really want to delete the preset '" + this.global.generator_settingsMap["Web.presets"] + "' ?" }
        }).onClose.subscribe(confirmed => {

          if (confirmed) {
            delete this.global.generator_presets[this.global.generator_settingsMap["Web.presets"]];
            this.global.generator_settingsMap["Web.presets"] = "[New Preset]";
            this.global.saveCurrentPresetsToFile();

            this.cd.markForCheck();
            this.cd.detectChanges();

            //console.log("Preset deleted");
          }
        });
      }
    }
  }

  exportPreset() {

    let presetName = this.global.generator_settingsMap["Web.presets"];
    let targetPreset = this.global.generator_presets[presetName];

    if (!targetPreset) {
      return;
    }

    if ((("isNewPreset" in targetPreset) && targetPreset.isNewPreset == true) || (("isDefaultPreset" in targetPreset) && targetPreset.isDefaultPreset == true)) {

      this.dialogService.open(DialogWindowComponent, {
        autoFocus: true, closeOnBackdropClick: true, closeOnEsc: true, hasBackdrop: true, hasScroll: false, context: { dialogHeader: "Warning", dialogMessage: "System presets can not be exported!" }
      });

      return;
    }

    let settingsToExport = targetPreset.settings;
    let exportObject = {
      name: presetName,
      settings: settingsToExport
    };

    let jsonString = JSON.stringify(exportObject, null, 2);
    let blob = new Blob([jsonString], { type: 'application/json' });
    let url = URL.createObjectURL(blob);

    let a = document.createElement('a');
    a.href = url;
    a.download = presetName.replace(/[^a-z0-9]/gi, '_') + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  importPresets(fileInput: HTMLInputElement) {
    fileInput.click();
  }

  async onImportFilesSelected(event: Event) {

    let input = event.target as HTMLInputElement;
    let files = input.files;

    if (!files || files.length === 0) {
      return;
    }

    let importedCount = 0;
    let skippedCount = 0;
    let errorCount = 0;
    let errorMessages: string[] = [];

    for (let i = 0; i < files.length; i++) {
      let file = files[i];

      try {
        let fileContent = await this.global.readFileIntoMemoryWeb(file, false);

        if (!fileContent || fileContent.length < 1) {
          errorCount++;
          errorMessages.push(`${file.name}: File is empty`);
          continue;
        }

        if (fileContent.length > (1000 * 1000)) {
          errorCount++;
          errorMessages.push(`${file.name}: File is too large (max 1MB)`);
          continue;
        }

        let parsedContent;
        try {
          parsedContent = JSON.parse(fileContent);
        }
        catch (parseErr) {
          errorCount++;
          errorMessages.push(`${file.name}: Invalid JSON syntax`);
          continue;
        }

        if (!parsedContent || typeof parsedContent !== 'object') {
          errorCount++;
          errorMessages.push(`${file.name}: Invalid preset format`);
          continue;
        }

        let presetName: string;
        let presetSettings: any;

        if ('name' in parsedContent && 'settings' in parsedContent && typeof parsedContent.settings === 'object') {
          presetName = parsedContent.name;
          presetSettings = parsedContent.settings;
        }
        else if (Object.keys(parsedContent).length > 0) {
          presetName = file.name.replace(/\.json$/i, '');
          presetSettings = parsedContent;
        }
        else {
          errorCount++;
          errorMessages.push(`${file.name}: Empty or invalid preset`);
          continue;
        }

        if (!presetName || presetName.trim().length === 0) {
          presetName = file.name.replace(/\.json$/i, '');
        }
        presetName = presetName.trim();

        //Verify settings before accepting a preset file
        let verified = true;

        for (let settingName of Object.keys(presetSettings)) {

          if (!(settingName in this.global.generator_settingsMap)) {
            errorCount++;
            errorMessages.push(`${file.name}: Invalid setting name: ${settingName}`);
            verified = false;
            break;
          }
        }

        if (!verified)
          break;

        let existingPreset = this.global.generator_presets[presetName];
        if (existingPreset) {
          if (("isNewPreset" in existingPreset) || ("isDefaultPreset" in existingPreset) || ("isProtectedPreset" in existingPreset)) {
            let suffix = 1;
            let newName = presetName + "_" + suffix;
            while (this.global.generator_presets[newName]) {
              suffix++;
              newName = presetName + "_" + suffix;
            }
            presetName = newName;
          }
        }

        this.global.generator_presets[presetName] = { settings: presetSettings };
        importedCount++;

      }
      catch (ex) {
        errorCount++;
        errorMessages.push(`${file.name}: ${ex.error || 'Unknown error'}`);
      }
    }

    input.value = '';

    if (importedCount > 0) {
      this.global.saveCurrentPresetsToFile();
      this.cd.markForCheck();
      this.cd.detectChanges();
    }

    let message = '';
    if (importedCount > 0) {
      message += `Successfully imported ${importedCount} preset${importedCount > 1 ? 's' : ''}.`;
    }
    if (skippedCount > 0) {
      message += ` Skipped ${skippedCount} duplicate${skippedCount > 1 ? 's' : ''}.`;
    }
    if (errorCount > 0) {
      message += ` Failed to import ${errorCount} file${errorCount > 1 ? 's' : ''}.`;
      if (errorMessages.length > 0) {
        message += '\n\nErrors:\n' + errorMessages.slice(0, 5).join('\n');
        if (errorMessages.length > 5) {
          message += `\n... and ${errorMessages.length - 5} more`;
        }
      }
    }

    if (message.length > 0) {
      this.dialogService.open(DialogWindowComponent, {
        autoFocus: true, closeOnBackdropClick: true, closeOnEsc: true, hasBackdrop: true, hasScroll: false,
        context: { dialogHeader: errorCount > 0 && importedCount === 0 ? "Error" : "Import Complete", dialogMessage: message }
      });
    }

    console.log(`Preset import complete: ${importedCount} imported, ${skippedCount} skipped, ${errorCount} errors`);
  }

  //Button settings type listeners
  openOutputDir() { //Electron only

    var path = "";

    if (!this.global.generator_settingsMap["output_dir"] || this.global.generator_settingsMap["output_dir"].length < 1)
      path = "Output";
    else
      path = this.global.generator_settingsMap["output_dir"];

    this.global.createAndOpenPath(path).then(() => {
      console.log("Output dir opened");
    }).catch(err => {
      console.error("Error:", err);

      if (err.message.includes("no such file or directory")) {
        this.dialogService.open(DialogWindowComponent, {
          autoFocus: true, closeOnBackdropClick: true, closeOnEsc: true, hasBackdrop: true, hasScroll: false, context: { dialogHeader: "Error", dialogMessage: "The specified output directory does not exist!" }
        });
      }
      else {
        this.dialogService.open(DialogWindowComponent, {
          autoFocus: true, closeOnBackdropClick: true, closeOnEsc: true, hasBackdrop: true, hasScroll: false, context: { dialogHeader: "Error", dialogMessage: err }
        });
      }
    });
  }

  openPythonDir() { //Electron only

    this.global.createAndOpenPath("").then(() => {
      console.log("Python dir opened");
    }).catch(err => {
      console.error("Error:", err);

      this.dialogService.open(DialogWindowComponent, {
        autoFocus: true, closeOnBackdropClick: true, closeOnEsc: true, hasBackdrop: true, hasScroll: false, context: { dialogHeader: "Error", dialogMessage: err }
      });
    });
  }

  //WWR only
  openRandomStartingItemsWindow(setting: any, assignmentSettingsMap: any, assignmentSettingName: string, settingDefault: any, settingText: string, settingTooltip: string) {
    const dialogRef = this.dialogService.open(WWRGuiDetailedConfigWindowComponent, {
      autoFocus: true, 
      closeOnBackdropClick: true, 
      closeOnEsc: true, 
      hasBackdrop: true, 
      hasScroll: false,
      bounds: {
        widthRatio: 0.78,
        heightRatio: 0.78,
        mobileWidthRatio: 0.99,
        mobileHeightRatio: 0.75,
        maxViewportHeightRatio: 0.8,
        verticalOffset: 40,
        verticalOffsetMinWidth: 1001,
      },
      context: { 
        dialogHeader: settingText, 
        setting, 
        assignmentSettingsMap, 
        assignmentSettingName, 
        sectionSettings: this.sectionSettings, 
        configMode: 'randomStartingItemGroups'
      }
    });
    dialogRef.onClose.subscribe(result => {
      if (result) {
        this.app.afterSettingChange();
      }
    });
  }

  openHintPrioritiesWindow(setting: any, assignmentSettingsMap: any, assignmentSettingName: string, settingDefault: any, settingText: string, settingTooltip: string, event?: any) {
    //Backup existing settings
    let overrideHintPriorities = JSON.parse(JSON.stringify(this.assignmentSettingsMap['GameplaySettings.OverrideHintPriorities'] || []));
    let overrideImportanceIndicatorTiers = JSON.parse(JSON.stringify(this.assignmentSettingsMap['GameplaySettings.OverrideImportanceIndicatorTiers'] || []));
    let overrideHintItemCaps = JSON.parse(JSON.stringify(this.assignmentSettingsMap['GameplaySettings.OverrideHintItemCaps'] || []));

    const dialogRef = this.dialogService.open(WWRGuiDetailedConfigWindowComponent, {
      autoFocus: true, 
      closeOnBackdropClick: true, 
      closeOnEsc: true, 
      hasBackdrop: true, 
      hasScroll: false,
      bounds: {
        widthRatio: 0.78,
        heightRatio: 0.78,
        mobileWidthRatio: 0.99,
        mobileHeightRatio: 0.75,
        maxViewportHeightRatio: 0.8,
        verticalOffset: 40,
        verticalOffsetMinWidth: 1001,
      },
      context: { 
        dialogHeader: settingText, 
        setting, 
        assignmentSettingsMap, 
        assignmentSettingName,
        sectionSettings: this.sectionSettings,
        configMode: 'hintPriorities'
      }
    });

    dialogRef.onClose.subscribe(result => {

      if (result) {
        //Save
        this.app.afterSettingChange();
      }
      else {
        //Revert values
        this.assignmentSettingsMap['GameplaySettings.OverrideHintPriorities'] = overrideHintPriorities;
        this.assignmentSettingsMap['GameplaySettings.OverrideImportanceIndicatorTiers'] = overrideImportanceIndicatorTiers;
        this.assignmentSettingsMap['GameplaySettings.OverrideHintItemCaps'] = overrideHintItemCaps;
      }
    });
  }

  generateDictSetting(mainSetting, keySetting) {

    let newKeySetting = { ...keySetting };
    newKeySetting.type = mainSetting.inner_type;

    return newKeySetting;
  }

  evaluateLinkedDictSettingVisibility(dictSetting: any, allDictSettings: any, currSelectedDictKey: string, visibilitySettingsMap: any) {

    //Note: Only supports simple complexity
    let visibilityObj = {};

    //By default every dict sub setting is enabled
    visibilityObj[dictSetting.name] = true;

    //Immediately return disabled if the dict setting is disabled globally
    if (!visibilitySettingsMap[dictSetting.name]) {
      visibilityObj[dictSetting.name] = false;
      return visibilityObj;
    }

    //See if any other dict setting disables this setting with the current key selected
    for (let setting of allDictSettings) {

      if (setting.type == "Checkbutton" && setting.options) {

        for (let option of setting.options) {

          if ("controls_visibility_setting" in option) {
            let settingsList = option.controls_visibility_setting.split(",");

            if (settingsList.indexOf(dictSetting.name) != -1) {

              let currentValue = this.global.generator_settingsMap[setting.name][currSelectedDictKey];

              if (currentValue === option.name) {
                //console.log("In active key:", currSelectedDictKey, dictSetting.name, "is actively disabled by:", setting.name, "being set to:", option.name);
                visibilityObj[dictSetting.name] = false;
                return visibilityObj;
              }
            }
          }
        }
      }
    }

    return visibilityObj;
  }

  onFileInputChange(event: any) {
    // Handle the input change and call the original afterSettingChange method
    this.app.afterSettingChange();
  }
}
