import random
import pytest
from wwrando import make_argparser
from options.randomized.weight_sets import parse_weight_data
from options.randomized.weights import ConditionalOptionWeight, MalformedWeightsFile
from options.wwrando_options import Options, RandomSettingsPreset
from randomizer import WWRandomizer
from randomizers.settings import SettingsRandomizer
from wwr_ui import randomizer_window
from wwr_ui.random_settings_weights_window import RSWeightsWindow

PROGRESSION, BOTH = RandomSettingsPreset.DEFAULT_PROGRESSION, RandomSettingsPreset.DEFAULT_BOTH

RULES = {
  "rainbow_rupee_progress": lambda o: o.progression_expensive_purchases,
  "wallet_fill_behavior": lambda o: o.progression_expensive_purchases or o.progression_triforce_charts,
  "speedup_tingle_jail": lambda o: (
    o.progression_free_gifts or o.progression_island_puzzles or o.progression_rupee_overworld
    or o.progression_misc or o.progression_triforce_charts
    or (o.progression_mail and o.progression_dungeons and o.progression_expensive_purchases)
  ),
  "kamo_any_moon_phase": lambda o: o.progression_long_sidequests,
  "fix_auction": lambda o: o.progression_expensive_purchases and o.progression_minigames,
  "shorten_mail_minigame": lambda o: o.progression_minigames,
  "skip_drc_plat_cs": lambda o: o.progression_dungeons,
  "add_drops": lambda o: o.progression_big_octos_gunboats,
  "quick_gohma": lambda o: o.progression_dungeons,
  "simplified_triforce_chart_deciphering": lambda o: o.progression_triforce_charts,
}
# Boss rematches are only managed by Default Both.
RULES_BY_PRESET = {
  PROGRESSION: RULES,
  BOTH: RULES | {"quick_gohma": lambda o: o.progression_dungeons or not o.skip_rematch_bosses},
}
# These are left for the user to choose.
UNMANAGED = [
  "split_interdungeon_warps_by_required", "remove_ballad_of_gales_warp_in_cutscene", "mila_speedup",
  "speedup_lenzos_assistant", "always_skip_triforce_cutscene",
]

def make_rando(tmp_path, preset, **options):
  options = Options(randomize_settings=True, random_settings_preset=preset, **options)
  return WWRandomizer("test", "", str(tmp_path), options, cmd_line_args=make_argparser().parse_args(args=["--dry"]))

@pytest.mark.parametrize("skip_rematch_bosses", [True, False])
@pytest.mark.parametrize("preset", [PROGRESSION, BOTH])
def test_dev_features_follow_rolled_settings(tmp_path, monkeypatch, preset, skip_rematch_bosses):
  rando = make_rando(tmp_path, preset, skip_rematch_bosses=skip_rematch_bosses)
  monkeypatch.setattr(SettingsRandomizer, "rng", random.Random(0))
  seen = {name: set() for name in RULES}
  for _ in range(1000):
    rando.random_settings.select_settings()
    for name, rule in RULES_BY_PRESET[preset].items():
      assert rando.options[name] == rule(rando.options), name
      seen[name].add(rando.options[name])
  assert all(values == {True, False} for values in seen.values())

def test_only_default_presets_have_rules():
  for preset in RandomSettingsPreset:
    names = {w.name for w in SettingsRandomizer.weights(preset) if isinstance(w, ConditionalOptionWeight)}
    assert names == set(RULES_BY_PRESET.get(preset, {}))

@pytest.mark.parametrize("preset", [PROGRESSION, BOTH])
def test_rules_are_shown_in_gui(qtbot, tmp_path, monkeypatch, preset):
  monkeypatch.setattr(randomizer_window, "SETTINGS_PATH", str(tmp_path / "settings.txt"))
  window = randomizer_window.WWRandomizerWindow(cmd_line_args=make_argparser().parse_args(args=[]))
  qtbot.addWidget(window)
  window.set_option_value("random_settings_preset", preset)
  window.set_option_value("randomize_settings", True)
  window.update_settings()
  is_enabled = lambda name: window.findChild(randomizer_window.QWidget, name).isEnabled()
  assert not any(is_enabled(name) for name in RULES)
  assert all(is_enabled(name) for name in UNMANAGED)
  
  text = RSWeightsWindow(window, preset, window.random_settings_weights[preset]).ui.weightsText.toPlainText()
  assert "Ten of the Miscellaneous Dev Features" in text
  assert text.count("On with ") == len(RULES)
  assert "On with Progression Expensive Purchases AND Progression Minigames" in text
  assert ("Skip Boss Rematches off" in text) == (preset == BOTH)

def test_non_spoiler_log_shows_rules_but_not_results(tmp_path):
  rando = make_rando(tmp_path, BOTH)
  rando.random_settings.randomize()
  assert not any(name in rando.get_log_header() for name in RULES)
  assert "\tkamo_any_moon_phase: On with progression_long_sidequests\n" in rando.random_settings.write_to_non_spoiler_log()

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
    parse_weight_data({"default_progression": {"name": PROGRESSION.value, "weights": entries}})
