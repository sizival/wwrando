import os
import re
import pytest
from wwrando import make_argparser
from gclib.bmg import BMG, TextBoxType
from gclib.gcm import GCM
from gclib.rarc import RARC
from gclib.yaz0_yay0 import Yaz0
from options.wwrando_options import Options, RandomSettingsPreset
from randomizer import WWRandomizer
from randomizers.settings import SettingsRandomizer
from wwlib.dzx import DZx, ACTR

LOGIC_TWEAKS = ["always_double_magic", "open_drc", "totg_tablet_from_start", "sunlight_arrows"]
SIGN_TEXT = {
  "always_double_magic": ("The power of magic is split in two.", "The power of magic has been doubled."),
  "open_drc": ("The path to Dragon Roost Cavern is obstructed.", "The path to Dragon Roost Cavern has been opened."),
  "totg_tablet_from_start": (
    "The Servants of the Tower lie dormant.",
    "The Servants of the Tower have already been guided to their places of truth.",
  ),
  "sunlight_arrows": (
    "The way to Jalhalla cannot be opened by the Light Arrows.",
    "The power of the sun has touched the rays of the Light Arrows.",
  ),
}

@pytest.mark.parametrize("preset", [RandomSettingsPreset.DEFAULT_PROGRESSION, RandomSettingsPreset.DEFAULT_BOTH])
def test_logic_tweak_weights(preset):
  weights = {weight.name: weight for weight in SettingsRandomizer.weights(preset)}
  for name in LOGIC_TWEAKS:
    assert dict(weights[name].choices)[True] * 100 == 50

def read_windfall_sign(iso_path):
  gcm = GCM(iso_path)
  gcm.read_entire_disc()
  def get_arc(path):
    data = gcm.read_file_data(path)
    if Yaz0.check_is_compressed(data):
      data = Yaz0.decompress(data)
    arc = RARC(data)
    arc.read()
    return arc
  dzr = get_arc("files/res/Stage/sea/Room11.arc").get_file("room.dzr", DZx)
  signs = [actor for actor in dzr.entries_by_type(ACTR) if actor.name == "Kanban"]
  if not signs:
    return None
  assert len(signs) == 1
  bmg = get_arc("files/res/Msg/bmgres.arc").get_file("zel_00.bmg", BMG)
  return bmg.messages_by_id[signs[0].message_id]

@pytest.mark.saving
@pytest.mark.parametrize("preset, seed", [
  (None, "a"), (RandomSettingsPreset.PAIRINGS, "a"),
  (RandomSettingsPreset.DEFAULT_PROGRESSION, "a"), (RandomSettingsPreset.DEFAULT_PROGRESSION, "b"),
  (RandomSettingsPreset.DEFAULT_BOTH, "a"),
])
def test_windfall_sign_matches_rolled_settings(tmp_path, preset, seed):
  options = Options(randomize_settings=preset is not None, random_settings_preset=preset or RandomSettingsPreset.DEFAULT_PROGRESSION)
  rando = WWRandomizer(seed, os.environ["WW_GZLE01_STRIPPED_PATH"], str(tmp_path), options, cmd_line_args=make_argparser().parse_args(args=[]))
  rando.randomize_all()
  iso_path = next(tmp_path.glob("*.iso"))
  msg = read_windfall_sign(iso_path)
  iso_path.unlink() # Don't leave over 1 GB per test in the temp folder.
  if preset not in (RandomSettingsPreset.DEFAULT_PROGRESSION, RandomSettingsPreset.DEFAULT_BOTH):
    assert msg is None
    return
  assert msg.text_box_type == TextBoxType.WOOD
  lines = re.sub(r"\\\{[^}]*\}", "", msg.string).split("\n")
  boxes = [" ".join(lines[i:i+4]).strip() for i in range(0, len(lines) - 1, 4)]
  assert boxes == ["The winds of change blow across the Great Sea."] + [SIGN_TEXT[name][rando.options[name]] for name in LOGIC_TWEAKS]
