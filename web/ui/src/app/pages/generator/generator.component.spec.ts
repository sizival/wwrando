import { GeneratorComponent } from './generator.component';

function deferred<T>() {
  let resolve: (value: T) => void;
  let reject: (error: unknown) => void;
  const promise = new Promise<T>((accept, fail) => { resolve = accept; reject = fail; });
  return { promise, resolve, reject };
}

describe('Generator permalink requests', () => {
  let component: GeneratorComponent;
  let global: any;
  let dialogs: any;

  beforeEach(() => {
    global = jasmine.createSpyObj('GUIGlobal', [
      'getGlobalVar', 'convertSettingsToString', 'convertStringToSettings',
      'saveCurrentSettingsToFile', 'applySettingsObject',
    ]);
    global.getGlobalVar.and.returnValue(false);
    global.generator_settingsMap = { settings_string: 'previous-permalink' };
    dialogs = jasmine.createSpyObj('dialogs', ['open']);
    const cd = jasmine.createSpyObj('ChangeDetectorRef', ['markForCheck', 'detectChanges']);
    component = new GeneratorComponent(null, cd, global, dialogs);
    component.generatorBusy = false;
    component.seedString = 'OriginalSeed';
    spyOn(component, 'recheckAllSettings');
  });

  it('blocks overlapping web requests and clears busy state after Get succeeds', async () => {
    const request = deferred<string>();
    global.convertSettingsToString.and.returnValue(request.promise);
    const completed = component.getSettingsString();
    expect(component.busy).toBeTrue();
    expect(component.settingsLocked).toBeTrue();
    component.getSettingsString();
    component.importSettingsString();
    expect(global.convertSettingsToString).toHaveBeenCalledOnceWith('OriginalSeed');
    expect(global.convertStringToSettings).not.toHaveBeenCalled();
    request.resolve('new-permalink');
    await completed;
    expect(global.generator_settingsMap.settings_string).toBe('new-permalink');
    expect(global.saveCurrentSettingsToFile).toHaveBeenCalled();
    expect(component.busy).toBeFalse();
    expect(component.settingsLocked).toBeFalse();
  });

  it('unlocks after a failed Get and retains the previous permalink', async () => {
    global.convertSettingsToString.and.returnValue(Promise.reject({ error: 'Unavailable' }));
    await component.getSettingsString();
    expect(component.busy).toBeFalse();
    expect(component.settingsLocked).toBeFalse();
    expect(global.generator_settingsMap.settings_string).toBe('previous-permalink');
    expect(dialogs.open).toHaveBeenCalled();
  });

  it('applies imported settings and seed before unblocking', async () => {
    const request = deferred<any>();
    global.convertStringToSettings.and.returnValue(request.promise);
    const completed = component.importSettingsString();
    expect(component.busy).toBeTrue();
    const settings = { seed: 'ImportedSeed', swift_sail: true };
    request.resolve(settings);
    await completed;
    expect(global.convertStringToSettings).toHaveBeenCalledOnceWith('previous-permalink');
    expect(component.seedString).toBe('ImportedSeed');
    expect(global.applySettingsObject).toHaveBeenCalledWith(settings);
    expect(component.recheckAllSettings).toHaveBeenCalledWith('', false, true);
    expect(component.busy).toBeFalse();
  });

  it('preserves the current seed when importing settings without a seed', async () => {
    global.convertStringToSettings.and.returnValue(Promise.resolve({ seed: '%WebSettings%' }));
    await component.importSettingsString();
    expect(component.seedString).toBe('OriginalSeed');
    expect(component.busy).toBeFalse();
  });

  it('unblocks failed imports without applying settings', async () => {
    global.convertStringToSettings.and.returnValue(Promise.reject('invalid'));
    await component.importSettingsString();
    expect(component.busy).toBeFalse();
    expect(component.seedString).toBe('OriginalSeed');
    expect(global.applySettingsObject).not.toHaveBeenCalled();
    expect(dialogs.open).toHaveBeenCalled();
  });

  it('replays queued desktop edits when conversion completes', async () => {
    global.getGlobalVar.and.returnValue(true);
    const request = deferred<string>();
    global.convertSettingsToString.and.returnValue(request.promise);
    const completed = component.getSettingsString();
    expect(component.busy).toBeFalse();
    component.afterSettingChange(false);
    expect(component.settingsBusy).toBeTrue();
    const afterChange = spyOn(component, 'afterSettingChange');
    request.resolve('desktop-permalink');
    await completed;
    expect(afterChange).toHaveBeenCalledOnceWith(false);
    expect(component.settingsBusySaveOnly).toBeTrue();
    expect(component.busy).toBeFalse();
  });
});

describe('Random Settings visibility', () => {
  it('releases Season Roulette fields when a manual preset replaces both settings', () => {
    const settings = [
      { name: 'randomize_settings', type: 'Checkbutton', options: [
        { name: true }, { name: false, controls_visibility_setting: 'random_settings_preset' },
      ] },
      { name: 'random_settings_preset', type: 'Combobox', options: [
        { name: 'Default (Progression)', controls_visibility_setting: 'progression_dungeons' },
        { name: 'Season Roulette', controls_visibility_setting: 'progression_dungeons,hero_mode' },
      ] },
      { name: 'hero_mode', type: 'Checkbutton', options: [] },
      { name: 'progression_dungeons', type: 'Checkbutton', options: [] },
    ];
    const visibility = Object.fromEntries(settings.map(s => [s.name, true]));
    const global = {
      generator_settingsMap: { randomize_settings: true, random_settings_preset: 'Season Roulette' },
      generator_settingsVisibilityMap: visibility,
      getGlobalVar: () => [{ sections: [{ settings }] }],
      findSettingByName: (name: string) => settings.find(s => s.name === name),
    };
    const component = new GeneratorComponent(null, null, global as any, null);
    component.recheckAllSettings();
    expect(visibility.hero_mode).toBeFalse();

    global.generator_settingsMap = { randomize_settings: false, random_settings_preset: 'Default (Progression)' };
    component.recheckAllSettings('', false, true);
    expect(visibility.random_settings_preset).toBeFalse();
    expect(visibility.hero_mode).toBeTrue();
    expect(visibility.progression_dungeons).toBeTrue();
  });
});
