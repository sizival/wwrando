import json
from pathlib import Path

from options.wwrando_options import Options

MAPPING_PATH = Path(__file__).parent.parent / "web" / "config" / "settings_mapping.json"

# The web UI only shows the options listed in settings_mapping.json.
# If this fails, add the option to one of the mapping's sections, or to "excluded" if it shouldn't be on the web.
def test_every_option_is_mapped_for_web():
  mapping = json.loads(MAPPING_PATH.read_text(encoding="utf-8"))
  mapped = {
    name
    for group in ("tabs", "cosmetics")
    for tab in mapping[group]
    for section in tab["sections"]
    for name in section["settings"]
  }
  assert Options.by_name().keys() - mapped - mapping["excluded"].keys() == set()
