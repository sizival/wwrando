import random
import pytest
from wwrando import make_argparser
from options.randomized.weight_sets import parse_weight_data
from options.randomized.weights import MalformedWeightsFile
from options.wwrando_options import MilaSpeedup, Options, RandomSettingsPreset
from randomizer import WWRandomizer
from randomizers.settings import SettingsRandomizer
from wwr_ui import randomizer_window
from wwr_ui.random_settings_weights_window import RSWeightsWindow

PROGRESSION, BOTH = RandomSettingsPreset.DEFAULT_PROGRESSION, RandomSettingsPreset.DEFAULT_BOTH

DEFAULT_PRESETS = [PROGRESSION, BOTH]

# Both Default presets roll these independently of the other settings.
COIN_FLIPS = [
  "rainbow_rupee_progress", "wallet_fill_behavior", "speedup_tingle_jail", "skip_drc_plat_cs", "add_drops", "quick_gohma",
]
# These are left for the user to choose.
UNMANAGED_TOGGLES = [
  "kamo_any_moon_phase", "fix_auction", "shorten_mail_minigame", "simplified_triforce_chart_deciphering",
  "split_interdungeon_warps_by_required", "remove_ballad_of_gales_warp_in_cutscene", "speedup_lenzos_assistant",
  "always_skip_triforce_cutscene", "keep_duplicates_in_logic",
]
UNMANAGED = [*UNMANAGED_TOGGLES, "mila_speedup"]

# No preset currently uses enabled_if, so it's tested with these.
RULE_ENTRIES = [
  {"name": "progression_dungeons", "weight": "50%"},
  {"name": "progression_minigames", "weight": "50%"},
  {"name": "progression_expensive_purchases", "weight": "50%"},
  {"name": "skip_rematch_bosses", "weight": "50%"},
  {"name": "shorten_mail_minigame", "enabled_if": "progression_minigames"},
  {"name": "fix_auction", "enabled_if": {"all": ["progression_expensive_purchases", "progression_minigames"]}},
  {"name": "quick_gohma", "enabled_if": {"any": ["progression_dungeons", {"not": "skip_rematch_bosses"}]}},
]
RULES = {
  "shorten_mail_minigame": lambda o: o.progression_minigames,
  "fix_auction": lambda o: o.progression_expensive_purchases and o.progression_minigames,
  "quick_gohma": lambda o: o.progression_dungeons or not o.skip_rematch_bosses,
}

def parse_entries(entries):
  return parse_weight_data({"default_progression": {"name": PROGRESSION.value, "weights": entries}})

@pytest.fixture
def rule_weights(monkeypatch):
  weights = parse_entries(RULE_ENTRIES)
  monkeypatch.setattr(SettingsRandomizer, "_weights", weights)
  return weights[PROGRESSION]

def make_rando(tmp_path, preset, **options):
  options = Options(randomize_settings=True, random_settings_preset=preset, **options)
  return WWRandomizer("test", "", str(tmp_path), options, cmd_line_args=make_argparser().parse_args(args=["--dry"]))

@pytest.mark.parametrize("preset", DEFAULT_PRESETS)
def test_dev_features_are_coin_flips(tmp_path, monkeypatch, preset):
  rando = make_rando(tmp_path, preset)
  monkeypatch.setattr(SettingsRandomizer, "rng", random.Random(0))
  counts = dict.fromkeys(COIN_FLIPS, 0)
  for _ in range(2000):
    rando.random_settings.select_settings()
    for name in COIN_FLIPS:
      counts[name] += rando.options[name]
  assert all(900 < count < 1100 for count in counts.values()), counts

@pytest.mark.parametrize("value", [True, False])
@pytest.mark.parametrize("preset", DEFAULT_PRESETS)
def test_unmanaged_dev_features_keep_the_users_choice(tmp_path, preset, value):
  rando = make_rando(tmp_path, preset, mila_speedup=MilaSpeedup.INSTANT, **dict.fromkeys(UNMANAGED_TOGGLES, value))
  rando.random_settings.randomize()
  assert all(rando.options[name] == value for name in UNMANAGED_TOGGLES)
  assert rando.options.mila_speedup == MilaSpeedup.INSTANT

@pytest.mark.parametrize("preset", DEFAULT_PRESETS)
def test_only_coin_flips_are_disabled_in_gui(qtbot, tmp_path, monkeypatch, preset):
  monkeypatch.setattr(randomizer_window, "SETTINGS_PATH", str(tmp_path / "settings.txt"))
  window = randomizer_window.WWRandomizerWindow(cmd_line_args=make_argparser().parse_args(args=[]))
  qtbot.addWidget(window)
  window.set_option_value("random_settings_preset", preset)
  window.set_option_value("randomize_settings", True)
  window.update_settings()
  is_enabled = lambda name: window.findChild(randomizer_window.QWidget, name).isEnabled()
  assert not any(is_enabled(name) for name in COIN_FLIPS)
  assert all(is_enabled(name) for name in UNMANAGED)

def test_rules_follow_rolled_settings(tmp_path, monkeypatch, rule_weights):
  rando = make_rando(tmp_path, PROGRESSION)
  monkeypatch.setattr(SettingsRandomizer, "rng", random.Random(0))
  seen = {name: set() for name in RULES}
  for _ in range(200):
    rando.random_settings.select_settings()
    for name, rule in RULES.items():
      assert rando.options[name] == rule(rando.options), name
      seen[name].add(rando.options[name])
  assert all(values == {True, False} for values in seen.values())

def test_rules_are_shown_in_weights_window(qtbot, tmp_path, monkeypatch, rule_weights):
  monkeypatch.setattr(randomizer_window, "SETTINGS_PATH", str(tmp_path / "settings.txt"))
  window = randomizer_window.WWRandomizerWindow(cmd_line_args=make_argparser().parse_args(args=[]))
  qtbot.addWidget(window)
  text = RSWeightsWindow(window, PROGRESSION, rule_weights).ui.weightsText.toPlainText()
  assert text.count("On with ") == len(RULES)
  assert "On with Progression Expensive Purchases AND Progression Minigames" in text
  assert "Skip Boss Rematches off" in text

def test_non_spoiler_log_shows_rules_but_not_results(tmp_path, rule_weights):
  rando = make_rando(tmp_path, PROGRESSION)
  rando.random_settings.randomize()
  assert not any(name in rando.get_log_header() for name in RULES)
  assert "\tshorten_mail_minigame: On with progression_minigames\n" in rando.random_settings.write_to_non_spoiler_log()

@pytest.mark.parametrize("entries", [
  [{"name": "add_drops", "enabled_if": "not_an_option"}],
  [{"name": "mila_speedup", "enabled_if": "progression_mail"}], # Not a toggle.
  [{"name": "add_drops", "enabled_if": "num_required_bosses"}], # Not a toggle.
  [{"name": "add_drops", "enabled_if": {"any": []}}],
  [{"name": "add_drops", "enabled_if": {"xor": ["progression_mail"]}}],
  [{"name": "add_drops", "enabled_if": "progression_mail", "weight": "50%"}],
  # A rule can't depend on another rule, since the result would depend on their order.
  [{"name": "add_drops", "enabled_if": "fix_auction"}, {"name": "fix_auction", "enabled_if": "progression_mail"}],
], ids=str)
def test_invalid_rules_are_rejected(entries):
  with pytest.raises(MalformedWeightsFile):
    parse_entries(entries)
