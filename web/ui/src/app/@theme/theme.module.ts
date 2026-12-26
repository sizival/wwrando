import { ModuleWithProviders, NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { OverlayModule } from '@angular/cdk/overlay';

import { FooterComponent, HeaderComponent } from './components';
import { GUILayoutComponent } from './layouts';
import { ThemeSwitcher } from '../providers/theme-switcher.service';
import {
  WindowManagerPopoverDirective,
  WindowManagerPopoverPanelComponent,
} from '../windowing/window-manager-popover.directive';

const BASE_MODULES = [CommonModule, FormsModule, ReactiveFormsModule, OverlayModule];

const COMPONENTS = [
  HeaderComponent,
  FooterComponent,
  GUILayoutComponent,
  WindowManagerPopoverDirective,
  WindowManagerPopoverPanelComponent,
];

@NgModule({
  imports: [...BASE_MODULES],
  exports: [...BASE_MODULES, ...COMPONENTS],
  declarations: [...COMPONENTS],
})
export class ThemeModule {
  static forRoot(): ModuleWithProviders<ThemeModule> {
    return {
      ngModule: ThemeModule,
      providers: [ThemeSwitcher],
    };
  }
}
