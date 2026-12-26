# TWWR Random Settings web integration

This web UI builds on top of the randomizer and provides an Angular based user interface for user with the TWWR web generator.
While the UI is mostly settings and randomizer angostic, the settings and presets from the randomizer are defined through json config files in web/config.
In addition, settings_extra.json defines a mostly fixed set of settings that need specific handling on web.

## Build and verify

Run these commands from the randomizer root with Python 3.12 and a Node.js (v24+)

```sh
git submodule update --init -- gclib
python -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python web/wwrando_bridge.py --export-settings web/build/settings_list.json
python web/wwrando_bridge.py --export-settings web/build/settings_list.json --check
cp web/config/presets_default.json web/build/
cd web/ui
npm ci
npm run ng-prod
```

Use `npm run ng-dev` for the local UI. Seed generation and permalink requests
need the website backend. See [the development guide](ui/docs/dev.md) for Electron.
