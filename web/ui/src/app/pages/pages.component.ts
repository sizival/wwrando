import { Component, ChangeDetectionStrategy } from '@angular/core';
import { MENU_ITEMS } from './pages-menu';

@Component({
  selector: 'wwr-pages',
  template: `
    <wwr-gui-layout>
      <router-outlet></router-outlet>
    </wwr-gui-layout>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false
})
export class PagesComponent {
  menu = MENU_ITEMS;
}
