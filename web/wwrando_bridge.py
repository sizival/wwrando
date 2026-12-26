#!/usr/bin/env python3
"""Translate between the website's JSON protocol and the actual randomizer."""

import argparse
import ast
import base64
import binascii
from collections import Counter
import contextlib
from enum import Enum
from functools import cache
import hashlib
import inspect
import json
from pathlib import Path
import re
import signal
import subprocess
import sys
import time
import zlib

from ruamel.yaml import YAML

RANDO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RANDO_ROOT))

# Import the native CLI defaults without keeping its process-wide Ctrl+C handler.
interrupt_handler = signal.getsignal(signal.SIGINT)
from wwrando import make_argparser
signal.signal(signal.SIGINT, interrupt_handler)

import customizer
import tweaks
from asm import patcher
from gclib.gcm import GCM
from options.wwrando_options import Options
from randomizer import WWRandomizer
from version import VERSION, VERSION_WITHOUT_COMMIT
from wwr_ui.inventory import INVENTORY_ITEMS

import wwrp

PROTOCOL_VERSION = 1
MAX_PERMALINK_SIZE = 64 * 1024
# Keep stdout for JSON lines while redirecting native randomizer diagnostics to stderr.
ADAPTER_STDOUT = sys.stdout

# Settings shared by the GUI exporter and web requests
CONFIG_DIRECTORY = Path(__file__).with_name("config")
MAPPING = json.loads((CONFIG_DIRECTORY / "settings_mapping.json").read_text(encoding="utf-8"))
OPTIONS = Options.by_name()
HAS_RANDOM_SETTINGS = {"randomize_settings", "random_settings_preset"} <= OPTIONS.keys()
if HAS_RANDOM_SETTINGS:
  from randomizers.settings import SettingsRandomizer

EXPOSED_NAMES = [name for name in OPTIONS if name not in MAPPING["excluded"]]
COSMETIC_NAMES = {
  name
  for tab in MAPPING["cosmetics"]
  for section in tab["sections"]
  for name in section["settings"]
}
ITEM_COUNTS = Counter(INVENTORY_ITEMS)

TRAIL_SYMBOLS = (
  "sword_slash_trail_color",
  "elixir_soup_sword_trail_color",
  "parrying_sword_trail_color",
  "boomerang_trail_color",
)
MODEL_SYMBOLS = ("should_start_with_heros_clothes", "sail_draw_func", *TRAIL_SYMBOLS)


def location_choices():
  from logic.logic import Logic
  return [{"name": name, "text": name} for name in sorted(Logic.load_and_parse_item_locations())]


def trick_choices():
  from logic.tricks import ALL_TRICKS
  return [
    {"name": trick.name, "text": trick.name, "tooltip": trick.description}
    for trick in sorted(ALL_TRICKS, key=lambda trick: trick.name)
  ]


# Only load fork-specific data when the native option is present.
LIST_CHOICES = {"excluded_locations": location_choices, "enabled_tricks": trick_choices}


class AdapterError(Exception):
  pass


# Version and permalink compatibility
@cache
def upstream_tag_version(site_version):
  """Use the tagged commit so trackers can resolve permalinks from this web branch."""
  # Without a matching Git tag, use the site version for numeric releases so the
  # tracker won't try to fetch a missing tag. Keep the native fork label otherwise.
  fallback = site_version if VERSION_WITHOUT_COMMIT[0].isdigit() else VERSION_WITHOUT_COMMIT
  try:
    result = subprocess.run(
      ["git", "rev-parse", "--verify", "refs/tags/" + VERSION_WITHOUT_COMMIT + "^{commit}"],
      cwd=RANDO_ROOT, capture_output=True, text=True, check=False,
    )
    if result.returncode == 0:
      return VERSION_WITHOUT_COMMIT + "_" + result.stdout.strip()[:7]

    # Some releases use [prefix-]<native version>_<commit> instead.
    pattern = VERSION_WITHOUT_COMMIT + "_*"
    result = subprocess.run(
      ["git", "describe", "--tags", "--abbrev=0", "--match", pattern, "--match", "*-" + pattern],
      cwd=RANDO_ROOT, capture_output=True, text=True, check=False,
    )
  except OSError:
    return fallback
  commit = result.stdout.strip().rpartition(VERSION_WITHOUT_COMMIT + "_")[2]
  if result.returncode == 0 and re.fullmatch(r"[0-9a-fA-F]{7,40}", commit):
    return VERSION_WITHOUT_COMMIT + "_" + commit[:7]
  return fallback


def replace_permalink_version(permalink, expected_versions, replacement_version):
  """Translate only the version header. The native randomizer owns the packed settings."""
  try:
    raw = base64.b64decode(permalink, validate=True)
  except binascii.Error as error:
    raise AdapterError("Permalink is malformed") from error

  # Some forks (devTanjo3) wrap the full payload in zlib. Preserve the format the core produced.
  try:
    stream = zlib.decompressobj()
    decoded = stream.decompress(raw, MAX_PERMALINK_SIZE)
    if not stream.eof:
      raise AdapterError("Permalink is malformed or too large")
    compressed = True
  except zlib.error:
    decoded = raw
    compressed = False
  try:
    version, separator, payload = decoded.partition(b"\0")
    version = version.decode("ascii")
  except UnicodeDecodeError as error:
    raise AdapterError("Permalink is malformed") from error
  if not separator:
    raise AdapterError("Permalink is malformed")
  if isinstance(expected_versions, str):
    expected_versions = {expected_versions}
  if version not in expected_versions:
    raise AdapterError(
      "Permalink is for unsupported version %s, not %s" % (
        version, ", ".join(sorted(expected_versions))
      )
    )
  rewritten = replacement_version.encode("ascii") + separator + payload
  if compressed:
    rewritten = zlib.compress(rewritten)
  return base64.b64encode(rewritten).decode("ascii")


def encode_permalink(seed, options, site_version):
  permalink = WWRandomizer.encode_permalink(seed, options)
  return replace_permalink_version(permalink, VERSION, upstream_tag_version(site_version))


def decode_permalink(permalink, site_version):
  native_permalink = replace_permalink_version(
    permalink,
    {site_version, VERSION, VERSION_WITHOUT_COMMIT, upstream_tag_version(site_version)},
    VERSION,
  )
  return WWRandomizer.decode_permalink(native_permalink)


def encode_inventory_value(items):
  """Give progressive items distinct GUI IDs while keeping their native names in Options."""
  used = Counter()
  encoded = []
  for name in items:
    used[name] += 1
    if used[name] > ITEM_COUNTS[name]:
      raise AdapterError("Invalid or duplicate upstream starting item: %s" % name)
    encoded.append(f"{name}::{used[name]}" if ITEM_COUNTS[name] > 1 else name)
  return encoded


def decode_inventory_value(value):
  if not isinstance(value, list):
    raise AdapterError("starting_gear must be an array")
  available = list(INVENTORY_ITEMS)
  decoded = []
  for encoded_item in value:
    if isinstance(encoded_item, dict):
      encoded_item = encoded_item.get("name")
    if not isinstance(encoded_item, str):
      raise AdapterError("starting_gear entries must be strings")
    item_name = encoded_item.rsplit("::", 1)[0]
    if item_name not in available:
      raise AdapterError("Invalid or duplicate starting item: %s" % encoded_item)
    available.remove(item_name)
    decoded.append(item_name)
  return sorted(decoded), sorted(available)


def link_color_defaults(outfit=None):
  """The GUI lists both outfits. Native color changes only accept the active outfit's keys."""
  metadata = customizer.get_model_metadata("Link")
  colors = {}
  outfits = (outfit,) if outfit else ("hero", "casual")
  for prefix in outfits:
    for name, color in metadata.get(prefix + "_custom_colors", {}).items():
      colors.setdefault(name, list(color))
  return colors


def normalize_color(value, color_name):
  if isinstance(value, str):
    if "," in value:
      try:
        value = [int(component.strip()) for component in value.split(",")]
      except ValueError as error:
        raise AdapterError("Color %s has invalid RGB components" % color_name) from error
    else:
      value = value.lstrip("#")
      if len(value) not in [6, 8]:
        raise AdapterError("Color %s must contain 6 or 8 hexadecimal digits" % color_name)
      try:
        value = [int(value[index:index+2], 16) for index in range(0, len(value), 2)]
      except ValueError as error:
        raise AdapterError("Color %s is not valid hexadecimal" % color_name) from error
  if not isinstance(value, list) or len(value) not in [3, 4]:
    raise AdapterError("Color %s must be an RGB or RGBA array" % color_name)
  if any(type(component) is not int or component < 0 or component > 255 for component in value):
    raise AdapterError("Color %s components must be integers from 0 through 255" % color_name)
  return value


def normalize_option_value(option, value):
  """Reject invalid web input before native validation can silently reset it to defaults."""
  option_type = option.type
  if option.name == "custom_colors":
    if not isinstance(value, dict):
      raise AdapterError("custom_colors must be an object")
    unknown = sorted(value.keys() - link_color_defaults().keys())
    if unknown:
      raise AdapterError("Unknown Link colors: %s" % ", ".join(unknown))
    return {name: normalize_color(color, name) for name, color in value.items()}
  if option.name in LIST_CHOICES:
    if not isinstance(value, list) or any(not isinstance(item, str) for item in value):
      raise AdapterError(f"{option.name} must be an array of strings")
    if len(value) != len(set(value)):
      raise AdapterError(f"{option.name} must not contain duplicate entries")
    allowed = {entry["name"] for entry in LIST_CHOICES[option.name]()}
    unknown = sorted(set(value) - allowed)
    if unknown:
      raise AdapterError(f"Unknown entries for {option.name}: {', '.join(unknown)}")
    return sorted(value)
  if option_type is bool:
    if type(value) is not bool:
      raise AdapterError("%s must be a boolean" % option.name)
    return value
  if option_type is int:
    if type(value) is not int:
      raise AdapterError("%s must be an integer" % option.name)
    if option.minimum is not None and value < option.minimum:
      raise AdapterError("%s must be at least %d" % (option.name, option.minimum))
    if option.maximum is not None and value > option.maximum:
      raise AdapterError("%s must be at most %d" % (option.name, option.maximum))
    return value
  if isinstance(option_type, type) and issubclass(option_type, Enum):
    try:
      return option_type(value)
    except (TypeError, ValueError) as error:
      raise AdapterError("Invalid value for %s: %r" % (option.name, value)) from error
  raise AdapterError("Unsupported option type for %s" % option.name)


def build_options(settings, *, for_seed=False):
  """Translate web settings, leaving cosmetics at their defaults for shared seeds."""
  if settings is None:
    settings = {}
  if not isinstance(settings, dict):
    raise AdapterError("settings must be an object")

  options = Options()
  for name, value in settings.items():
    if name.startswith("Web.") or name in {"settings_string", "theme", "count"}:
      continue
    if for_seed and name in COSMETIC_NAMES:
      continue
    if name not in OPTIONS:
      raise AdapterError("Unknown randomizer setting: %s" % name)
    if name in MAPPING["excluded"]:
      if name == "randomized_gear" or (name == "custom_player_model" and value == "Link"):
        continue
      raise AdapterError("Setting is not available on the web: %s" % name)
    if name == "starting_gear":
      options.starting_gear, options.randomized_gear = decode_inventory_value(value)
    else:
      options[name] = normalize_option_value(OPTIONS[name], value)

  # The browser applies custom model archives after both server patches.
  options.disable_custom_player_voice = False
  options.disable_custom_player_items = False
  outfit = "casual" if options.player_in_casual_clothes else "hero"
  # Shared names (e.g. Pants) use the GUI palette for both outfits.
  colors = link_color_defaults() | options.custom_colors
  options.custom_colors = {name: colors[name] for name in link_color_defaults(outfit)}
  options.validate()
  if HAS_RANDOM_SETTINGS:
    SettingsRandomizer.normalize_options(options)
  return options


def serialize_options(options):
  settings = {}
  for name in EXPOSED_NAMES:
    value = options[name]
    if name == "starting_gear":
      value = encode_inventory_value(value)
    elif name == "custom_colors":
      value = {
        key: ", ".join(map(str, value.get(key, default)))
        for key, default in link_color_defaults().items()
      }
    elif isinstance(value, Enum):
      value = value.value
    settings[name] = value
  return settings


def split_settings(settings):
  gameplay, cosmetics = {}, {}
  for name, value in settings.items():
    target = cosmetics if name in COSMETIC_NAMES else gameplay
    target[name] = value
  return gameplay, cosmetics


# Angular settings and model patch symbols
def make_setting(option, default):
  setting = {
    "name": option.name,
    "text": " ".join(word.capitalize() for word in option.name.split("_")),
    "default": default,
    "tooltip": option.description,
    "shared": bool(option.permalink) and option.name not in COSMETIC_NAMES,
    "options": [],
  }
  option_type = option.type
  if option.name == "starting_gear":
    setting["type"] = "SearchBox"
    setting["options"] = [
      {"name": encoded, "text": name}
      for encoded, name in zip(encode_inventory_value(INVENTORY_ITEMS), INVENTORY_ITEMS)
    ]
  elif option.name in LIST_CHOICES:
    setting["type"] = "SearchBox"
    setting["options"] = LIST_CHOICES[option.name]()
  elif option.name == "custom_colors":
    setting["type"] = "Dictionary"
    setting["inner_type"] = "Color"
    setting["keys"] = [
      {
        "name": color_name,
        "text": color_name,
        "type": "Color",
        "default": color,
        "tooltip": "Link %s color." % color_name,
      }
      for color_name, color in default.items()
    ]
  elif option_type is bool:
    setting["type"] = "Checkbutton"
    setting["options"] = [
      {"name": True, "text": "checked"},
      {"name": False, "text": "unchecked"},
    ]
  elif isinstance(option_type, type) and issubclass(option_type, Enum):
    setting["type"] = "Combobox"
    setting["options"] = [
      {
        "name": member.value,
        "text": member.value,
        **({"tooltip": option.choice_descriptions[member]}
           if member in option.choice_descriptions else {}),
      }
      for member in option_type
    ]
  elif option_type is int:
    setting["type"] = "Numberinput"
    setting["min"] = option.minimum
    setting["max"] = option.maximum
    setting["size"] = "small"
  else:
    raise TypeError("Unsupported exposed option %s of type %r" % (option.name, option.type))
  return setting


def build_tabs(tabs, settings, mapped):
  """Angular uses ordered arrays to render the form and keyed objects for lookups."""
  ordered = []
  indexed = {}
  for tab in tabs:
    sections = []
    by_name = {}
    for section in tab["sections"]:
      for name in section["settings"]:
        apps = mapped.setdefault(name, set())
        if not apps.isdisjoint(tab["app_type"]):
          raise ValueError(f"Setting mapped more than once in the same app: {name}")
        apps.update(tab["app_type"])

      fields = section.copy()
      section_name = fields.pop("name")
      fields.setdefault("col_span", 2)
      items = {name: settings[name] for name in fields.pop("settings")}
      sections.append({"name": section_name, **fields, "settings": list(items.values())})
      by_name[section_name] = {**fields, "settings": items}

    ordered.append({**tab, "sections": sections})
    fields = tab.copy()
    tab_name = fields.pop("name")
    fields["sections"] = by_name
    indexed[tab_name] = fields
  return ordered, indexed


def build_schema():
  defaults = serialize_options(Options())
  settings = {name: make_setting(OPTIONS[name], value) for name, value in defaults.items()}
  for extra in json.loads((CONFIG_DIRECTORY / "settings_extra.json").read_text(encoding="utf-8")):
    settings.setdefault(extra["name"], {}).update(extra)

  if HAS_RANDOM_SETTINGS and "random_settings_preset" in settings:
    # Preserve the native option order for deterministic schema exports.
    for choice in settings["random_settings_preset"]["options"]:
      weights = SettingsRandomizer.weights(choice["name"])
      managed = [name for name in EXPOSED_NAMES if weights.is_managed(OPTIONS[name])]
      if managed:
        choice["controls_visibility_setting"] = ",".join(managed)

  mapped = {}
  tabs, tab_index = build_tabs(MAPPING["tabs"], settings, mapped)
  cosmetics, cosmetic_index = build_tabs(MAPPING["cosmetics"], settings, mapped)
  return {
    "settingsObj": {**tab_index, **cosmetic_index},
    "settingsArray": tabs + cosmetics,
    "cosmeticsObj": cosmetic_index,
    "cosmeticsArray": cosmetics,
    "distroArray": [],
    "presets": {},
  }


def build_symbols():
  """Read hardcoded model addresses from upstream source so updates follow this checkout."""
  yaml = YAML(typ="safe")
  yaml.allow_duplicate_keys = False
  with (RANDO_ROOT / "asm" / "custom_symbols.txt").open(encoding="utf-8") as symbol_file:
    upstream_symbols = yaml.load(symbol_file)
  resolved = {
    "should_start_with_heros_clothes": upstream_symbols["sys/main.dol"]["should_start_with_heros_clothes"],
  }
  color_function = ast.parse(inspect.getsource(customizer.change_player_custom_colors))
  for node in ast.walk(color_function):
    if not isinstance(node, ast.Call) or not isinstance(node.func, ast.Attribute) or node.func.attr != "write_data":
      continue
    if len(node.args) < 3 or not isinstance(node.args[2], ast.Name) or node.args[2].id not in TRAIL_SYMBOLS:
      continue
    name = node.args[2].id
    if name in resolved:
      raise ValueError("Duplicate model patch symbol: %s" % name)
    resolved[name] = ast.literal_eval(node.args[1])

  sail_function = ast.parse(inspect.getsource(tweaks.check_hide_ship_sail))
  sail_assignments = []
  for node in ast.walk(sail_function):
    if isinstance(node, ast.Assign) and any(isinstance(target, ast.Name) and target.id == "sail_draw_func_address" for target in node.targets):
      sail_assignments.append(ast.literal_eval(node.value))
  if len(sail_assignments) != 1:
    raise ValueError("Expected exactly one sail_draw_func_address assignment")
  resolved["sail_draw_func"] = sail_assignments[0]

  for name in MODEL_SYMBOLS:
    address = resolved.get(name)
    if type(address) is not int or not 0 <= address <= 0xFFFFFFFF:
      raise ValueError(f"Missing or invalid address for {name}")
  if len(set(resolved.values())) != len(resolved):
    raise ValueError("Duplicate model patch symbol addresses")
  return {
    "schema_version": 1,
    "model_patcher": {"codec_profile": "imagequant", "sword_tip_brk": True},
    "files": {
      "sys/main.dol": {
        "address_type": "virtual",
        "symbols": {name: "0x%08X" % resolved[name] for name in MODEL_SYMBOLS},
      },
    },
  }


def formatted_json(data):
  return json.dumps(data, ensure_ascii=False, indent=2) + "\n"


def provision_schema(output, check):
  """Write or verify the Angular settings schema and its companion patch symbols."""
  files = {
    output: formatted_json(build_schema()),
    output.with_name("symbols.json"): formatted_json(build_symbols()),
  }
  if check:
    for path, content in files.items():
      if not path.is_file() or path.read_text(encoding="utf-8") != content:
        print(f"Generated file differs from {path}", file=sys.stderr)
        return 1
    return 0

  output.parent.mkdir(parents=True, exist_ok=True)
  for path, content in files.items():
    path.write_text(content, encoding="utf-8", newline="\n")
  return 0


# Randomizer compatibility
def resolve_random_sea_companion(value, seed_patch):
  """Give everyone applying the same seed patch the same random companion."""
  from options.wwrando_options import SeaCompanion
  if value != SeaCompanion.RANDOM:
    return value
  choices = [SeaCompanion.MEDLI, SeaCompanion.MAKAR, SeaCompanion.BOTH]
  with Path(seed_patch).open("rb") as patch:
    digest = hashlib.file_digest(patch, "sha256").digest()
  return choices[int.from_bytes(digest[:8], "big") % len(choices)]


class WebRandomizer(WWRandomizer):
  """Keep upstream CLI defaults, disc validation and export hooks local to one web job."""

  def __init__(self, seed, source_iso, options, patch_path, encoder, *, site_version, cosmetic=False):
    self.site_version = site_version
    self.cosmetic = cosmetic
    self.patch_path = patch_path
    self.encoder = encoder
    self.patch_metadata = None
    super().__init__(
      seed, str(source_iso), str(patch_path.parent), options,
      cmd_line_args=make_argparser().parse_args([]),
    )

  @classmethod
  def encode_permalink(cls, seed, options, pretend_version=None):
    # Only forward a version override when the native core supplied one.
    if pretend_version is not None:
      return super().encode_permalink(seed, options, pretend_version=upstream_tag_version(pretend_version))
    return super().encode_permalink(seed, options)

  def verify_supported_version(self, clean_iso_path):
    """The seed patch changes the game ID before the cosmetic pass opens the disc."""
    if self.cosmetic:
      with open(clean_iso_path, "rb") as disc:
        if disc.read(6) == b"GZLE99":
          return
    super().verify_supported_version(clean_iso_path)

  def export_patch(self, _iso_path):
    """GCM expects an iterator of ISO write progress. WWRP reports progress directly."""
    self.patch_metadata = wwrp.build_patch(
      self.gcm, self.site_version, self.encoder, self.patch_path,
      self.patch_path.parent, progress_callback=progress,
    )
    return iter(())

  def save_randomized_iso(self):
    """Let upstream finish all archive edits, then intercept just this disc's final write."""
    self.gcm.export_disc_to_iso_with_changed_files = self.export_patch
    try:
      yield from super().save_randomized_iso()
    finally:
      del self.gcm.export_disc_to_iso_with_changed_files

  def apply_cosmetics(self):
    """Replay only the native tweaks that can vary between players of the same seed."""
    if self.options.invert_camera_x_axis:
      patcher.apply_patch(self, "invert_camera_x_axis")
    if self.options.invert_sea_compass_x_axis:
      patcher.apply_patch(self, "invert_sea_compass_x_axis")
    if self.options.switch_targeting_mode:
      tweaks.set_default_targeting_mode_to_switch(self)
    if hasattr(self.options, "sea_companion"):
      from options.wwrando_options import SeaCompanion
      if self.options.sea_companion in (SeaCompanion.MEDLI, SeaCompanion.BOTH):
        patcher.apply_patch(self, "medli_ship_companion")
      if self.options.sea_companion in (SeaCompanion.MAKAR, SeaCompanion.BOTH):
        patcher.apply_patch(self, "makar_ship_companion")
    tweaks.change_starting_clothes(self)
    customizer.change_player_custom_colors(self)

  def run(self):
    """Cosmetic jobs start from a randomized disc, so only the save pass is needed."""
    if self.cosmetic:
      self.apply_cosmetics()
      progress("building_patch")
      for _ in self.save_randomized_iso():
        pass
    else:
      self.randomize_with_progress()

    progress("finalizing_patch")
    if self.patch_metadata is None or not self.patch_path.is_file():
      raise AdapterError("Randomizer did not produce the expected WWR patch")
    return {"patch": str(self.patch_path), "patch_metadata": self.patch_metadata}

  def randomize_with_progress(self):
    """Map the desktop progress messages to the stages the website understands."""
    total = self.get_max_progress_length()
    previous = None
    for description, current in self.randomize():
      if current < 0:
        continue
      if description.startswith("Saving randomized ISO"):
        stage = "building_patch"
      elif description.startswith("Writing logs"):
        stage = "writing_logs"
      else:
        stage = "randomizing"
      if (stage, current) != previous:
        progress(stage, current, total, description)
        previous = (stage, current)


# Website JSON protocol
def emit(record):
  print(
    json.dumps(record, ensure_ascii=False, separators=(",", ":")),
    file=ADAPTER_STDOUT,
    flush=True,
  )


def progress(stage, current=None, total=None, detail=None):
  record = {"type": "progress", "stage": stage}
  if current is not None:
    record["current"] = current
  if total is not None:
    record["total"] = total
  if detail:
    record["detail"] = detail
  emit(record)


def settings_result(seed, options, site_version, *, from_permalink=False):
  settings = serialize_options(options)
  if from_permalink:
    # Permalinks omit colors. Importing one should preserve the user's current palette.
    settings.pop("custom_colors", None)
  gameplay, cosmetics = split_settings(settings)
  return {
    "seed": seed,
    "permalink": encode_permalink(seed, options, site_version),
    "settings": settings,
    "gameplay_settings": gameplay,
    "cosmetic_settings": cosmetics,
  }


def require_file(request, key):
  value = request.get(key)
  if not isinstance(value, str) or not Path(value).is_file():
    raise AdapterError(f"{key} is not a readable file")
  return Path(value)


def generated_log_paths(output_directory, seed):
  base_name = "WW Random %s" % seed
  non_spoiler_log = output_directory / (base_name + " - Non-Spoiler Log.txt")
  spoiler_log = output_directory / (base_name + " - Spoiler Log.txt")
  return {
    "non_spoiler_log": str(non_spoiler_log) if non_spoiler_log.is_file() else None,
    "spoiler_log": str(spoiler_log) if spoiler_log.is_file() else None,
  }


def generate_seed(seed, options, request, output_directory):
  source_iso = require_file(request, "source_iso")
  encoder = require_file(request, "vcdiff_encoder")
  settings = settings_result(seed, options, request["version"])
  started = time.perf_counter()
  randomizer = WebRandomizer(
    seed, source_iso, options, output_directory / f"{seed}.wwr", encoder,
    site_version=request["version"],
  )
  patch = randomizer.run()
  logs = generated_log_paths(output_directory, seed)
  # Keep the native permalink, RNG and any rolled options intact for races.
  if request["data"].get("race_seed") is True and not logs["spoiler_log"]:
    randomizer.write_spoiler_log()
    logs = generated_log_paths(output_directory, seed)
  return {
    **settings,
    **patch,
    **logs,
    "seed_hash": randomizer.seed_hash,
    "elapsed_seconds": round(time.perf_counter() - started, 3),
  }


def generate_cosmetics(data, request, output_directory):
  """Build a second patch against the exact disc produced by applying the seed patch."""
  source_iso = require_file(request, "source_iso")
  encoder = require_file(request, "vcdiff_encoder")
  seed_patch = require_file(request, "patch_path")
  seed_metadata = wwrp.inspect_patch(seed_patch)
  if seed_metadata["commissioned_version"] != request["version"]:
    raise AdapterError("Seed patch is for a different commissioned version")

  overrides = data.get("cosmetic_settings", {})
  if not isinstance(overrides, dict):
    raise AdapterError("cosmetic_settings must be an object")
  disallowed = sorted(
    name for name in overrides
    if not name.startswith("Web.") and name not in COSMETIC_NAMES
  )
  if disallowed:
    raise AdapterError("Non-cosmetic overrides are not allowed: %s" % ", ".join(disallowed))
  options = build_options(overrides)
  if hasattr(options, "sea_companion"):
    options.sea_companion = resolve_random_sea_companion(options.sea_companion, seed_patch)
  seed_state_path = output_directory / "seed-state.iso"
  progress("applying_seed")
  wwrp.apply_patch(source_iso, seed_patch, seed_state_path, encoder, output_directory)

  randomizer = WebRandomizer(
    "CosmeticPatch", seed_state_path, options, output_directory / "cosmetics.wwr", encoder,
    site_version=request["version"], cosmetic=True,
  )
  # Always recolor the original model to avoid compounding previous color changes.
  vanilla_gcm = GCM(str(source_iso))
  vanilla_gcm.read_entire_disc()
  link_path = "files/res/Object/Link.arc"
  randomizer.replace_raw_file(link_path, vanilla_gcm.read_file_data(link_path))
  patch = randomizer.run()
  patch["cosmetic_settings"] = split_settings(serialize_options(options))[1]
  if hasattr(options, "sea_companion"):
    patch["resolved_sea_companion"] = options.sea_companion.value
  return patch


def handle_request(request, output_directory):
  if not isinstance(request, dict):
    raise AdapterError("Request root must be an object")
  if request.get("protocol") != PROTOCOL_VERSION:
    raise AdapterError("Unsupported adapter protocol")
  site_version = request["version"]
  operation = request.get("operation")
  progress("validating")
  data = request.get("data", {})
  if not isinstance(data, dict):
    raise AdapterError("data must be an object")
  if operation == "generate-cosmetics":
    return generate_cosmetics(data, request, output_directory)
  if operation == "decode-settings":
    permalink = data.get("permalink")
    if not isinstance(permalink, str):
      raise AdapterError("permalink must be a string")
    seed, options = decode_permalink(permalink, site_version)
    return settings_result(seed, options, site_version, from_permalink=True)
  if operation not in ("encode-settings", "generate-seed"):
    raise AdapterError("Unsupported operation: %r" % operation)
  options = build_options(data.get("settings"), for_seed=operation == "generate-seed")
  seed = WWRandomizer.sanitize_seed(data.get("seed", ""))
  if not seed:
    raise AdapterError("seed is blank after sanitization")
  if operation == "encode-settings":
    return settings_result(seed, options, site_version)
  return generate_seed(seed, options, request, output_directory)


def main():
  parser = argparse.ArgumentParser(description=__doc__)
  parser.add_argument("--export-settings", type=Path, metavar="PATH", help="Write settings_list.json and adjacent symbols.json.")
  parser.add_argument("--check", action="store_true", help="Check exported files for differences.")
  parser.add_argument("request", type=Path, nargs="?")
  parser.add_argument("output_directory", type=Path, nargs="?")
  args = parser.parse_args()
  if args.export_settings:
    if args.request or args.output_directory:
      parser.error("--export-settings takes only the destination path")
    return provision_schema(args.export_settings, args.check)
  if args.check or not args.request or not args.output_directory:
    parser.error("provide request and output_directory, or --export-settings PATH [--check]")

  try:
    request = json.loads(args.request.read_text(encoding="utf-8"))
    args.output_directory.mkdir(parents=True, exist_ok=True)
    with contextlib.redirect_stdout(sys.stderr):
      result = handle_request(request, args.output_directory)
    progress("complete")
    emit({
      "type": "result",
      "success": True,
      "protocol": PROTOCOL_VERSION,
      "commissioned_version": request["version"],
      "randomizer_version": VERSION,
      **result,
    })
    return 0
  except Exception as error:
    print("WWR web adapter failed: %s" % error, file=sys.stderr)
    emit({
      "type": "result",
      "success": False,
      "protocol": PROTOCOL_VERSION,
      "error": str(error),
    })
    return 1


if __name__ == "__main__":
  raise SystemExit(main())
