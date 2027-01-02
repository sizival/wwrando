# How to develop

### Run the Electron GUI in dev mode

1. From the randomizer root, run `python web/wwrando_bridge.py --export-settings web/build/settings_list.json`.

2. Copy `web/config/presets_default.json` into `web/build/`.

3. Change the current directory to `web/ui/`.

4. Execute `npm ci` to install dependencies from `package-lock.json`.

5. Execute `npm run ng-dev` to start the Angular development server.

6. In a second shell in `web/ui/`, run `npm run electron-compile` followed by `npm run electron-dev`.

7. Once Electron starts, open DevTools with `Ctrl+Shift+I` or `F12`. Use `F5` to refresh the GUI if needed.

Any saved changes to a file will then prompt the GUI to hot reload, making debugging very easy. You will also see console.log() and the likes in the javascript console.
