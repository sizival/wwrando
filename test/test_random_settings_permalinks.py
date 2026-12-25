import random
from collections import Counter
import pytest
from wwrando import make_argparser
from options.wwrando_options import DungeonItemShuffleMode, Options, RandomSettingsPreset, SwordMode
from randomizer import WWRandomizer
from randomizers.settings import SettingsRandomizer
from wwr_ui import randomizer_window

PRESETS = list(RandomSettingsPreset)
# These locations are in categories that are off by default.
SAVAGE_LABYRINTH = "Outset Island - Savage Labyrinth - Floor 50"
SUNKEN_TREASURE = "Forsaken Fortress Sector - Sunken Treasure"

@pytest.fixture
def window(qtbot, tmp_path, monkeypatch):
  monkeypatch.setattr(randomizer_window, "SETTINGS_PATH", str(tmp_path / "settings.txt"))
  window = randomizer_window.WWRandomizerWindow(cmd_line_args=make_argparser().parse_args(args=[]))
  qtbot.addWidget(window)
  window.ui.seed.setText("test")
  return window

def set_options(window, **options):
  for name, value in options.items():
    window.set_option_value(name, value)
  window.update_settings()

def assert_paste_is_kept(window, options):
  permalink = WWRandomizer.encode_permalink("test", options)
  window.ui.permalink.setText(permalink)
  window.permalink_modified()
  assert window.ui.permalink.text() == permalink
  # Clicking Randomize updates the settings again, which must not change the permalink either.
  window.update_settings()
  assert window.ui.permalink.text() == permalink

def make_rando(options, tmp_path):
  return WWRandomizer("test", "", str(tmp_path), options, cmd_line_args=make_argparser().parse_args(args=["--dry"]))

@pytest.mark.parametrize("preset", PRESETS)
@pytest.mark.parametrize("previous", [
  {}, {"required_bosses": False}, {"progression_dungeons": False}, {"num_required_bosses": 6},
  {"add_shortcut_warps_between_dungeons": False}, {"hoho_hints": True}, {"hoho_hint_shards": True},
], ids=str)
def test_random_settings_permalink_ignores_previous_options(window, preset, previous):
  set_options(window, **previous)
  assert_paste_is_kept(window, Options(
    randomize_settings=True, random_settings_preset=preset, prioritize_required_bosses=True,
    starting_gear=Options().starting_gear + ["Progressive Sword", "DRC Dungeon Map"],
    excluded_locations=[SAVAGE_LABYRINTH],
  ))

@pytest.mark.parametrize("previous_preset", [None, *PRESETS])
def test_normal_permalink_ignores_previous_options(window, previous_preset):
  set_options(window, hoho_hint_shards=True, randomize_settings=previous_preset is not None, random_settings_preset=previous_preset or PRESETS[0])
  assert_paste_is_kept(window, Options(
    hoho_hints=True, num_item_hints=3, shuffle_small_keys=DungeonItemShuffleMode.ANYWHERE,
    progression_triforce_charts=True, randomize_charts=True, excluded_locations=[SUNKEN_TREASURE],
  ))

@pytest.mark.parametrize("preset", PRESETS)
@pytest.mark.parametrize("hoho_option", ["hoho_hints", "hoho_hint_shards"])
def test_toggling_random_settings_restores_options(window, preset, hoho_option):
  set_options(window, random_settings_preset=preset, **{hoho_option: True})
  before = window.get_all_options_from_widget_values()
  window.ui.randomize_settings.click()
  window.update_settings()
  assert "508 Locations" in window.ui.progression_locations_groupbox.title() # Every category could be rolled on.
  window.ui.randomize_settings.click()
  assert window.get_all_options_from_widget_values() == before

# The seed hash depends on do_not_generate_spoiler_log, which some presets manage.
@pytest.mark.parametrize("no_spoiler_log", [False, True])
@pytest.mark.parametrize("preset", PRESETS)
def test_displayed_seed_hash_matches_randomizer(window, tmp_path, preset, no_spoiler_log):
  set_options(window, do_not_generate_spoiler_log=no_spoiler_log, random_settings_preset=preset, randomize_settings=True)
  rando = make_rando(window.get_all_options_from_widget_values(), tmp_path)
  assert rando.permalink == window.ui.permalink.text()
  assert rando.seed_hash in window.ui.seed_hash_label.text()

# Turning off dungeons also turns off required bosses, which in turn must turn off prioritize_required_bosses right away.
# Otherwise the permalink would change on the next update, such as when clicking Randomize.
def test_disabling_dungeons_settles_in_one_update(window):
  set_options(window, prioritize_required_bosses=True)
  window.ui.progression_dungeons.click()
  permalink = window.ui.permalink.text()
  window.update_settings()
  assert window.ui.permalink.text() == permalink

# Only one of the two Ho Ho hint options can be used at a time. If a preset manages one, the user must not be able to turn
# on the other, or it could conflict with what the preset rolls.
@pytest.mark.parametrize("preset", PRESETS)
@pytest.mark.parametrize("previous", ["hoho_hints", "hoho_hint_shards"])
def test_user_cannot_set_hoho_options(window, tmp_path, preset, previous):
  set_options(window, random_settings_preset=preset, randomize_settings=True, **{previous: True})
  for name in ["hoho_hints", "hoho_hint_shards"]:
    assert SettingsRandomizer.weights(preset).is_managed(Options.by_name()[name])
    assert not window.findChild(randomizer_window.QWidget, name).isEnabled()
  options = make_rando(window.get_all_options_from_widget_values(), tmp_path).options
  assert not options.hoho_hints and not options.hoho_hint_shards # Neither is on until the preset is rolled.

# Starting gear chosen by the user could cancel out what a preset rolls, such as starting without a sword.
@pytest.mark.parametrize("preset", PRESETS)
def test_user_cannot_set_starting_gear(window, tmp_path, preset):
  swords = 3*["Progressive Sword"]
  user_gear = Options().starting_gear + swords
  remaining_gear = list((Counter(Options().randomized_gear) - Counter(swords)).elements())
  set_options(window, sword_mode=SwordMode.START_WITH_SWORD, starting_gear=user_gear, randomized_gear=remaining_gear)
  set_options(window, random_settings_preset=preset, randomize_settings=True)
  assert not window.findChild(randomizer_window.QWidget, "starting_gear").isEnabled()
  rando = make_rando(window.get_all_options_from_widget_values(), tmp_path)
  rando.random_settings.randomize()
  assert "Progressive Sword" not in rando.options.starting_gear
  set_options(window, randomize_settings=False)
  assert sorted(window.get_option_value("starting_gear")) == sorted(user_gear)

@pytest.mark.parametrize("preset", PRESETS)
def test_presets_never_roll_both_hoho_options(preset):
  for seed in range(500):
    rng = random.Random(seed)
    rolled = {}
    for weight in SettingsRandomizer.weights(preset):
      rolled.update(weight.roll(rng))
    assert not (rolled.get("hoho_hints") and rolled.get("hoho_hint_shards"))
