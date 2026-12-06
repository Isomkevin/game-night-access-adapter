"""Phone tilt and extension presses share one OS keyboard without lifting each other's keys."""

from access_adapter.bridge import SensorBridge
from access_adapter.keys import KeyInjector, SharedKeyboard
from access_adapter.remote import RemotePresses
from access_adapter.state import AppState
from tests.test_api import _adb
from tests.test_keys import FakeKeyboard


def test_key_goes_up_only_after_its_last_holder():
    board = FakeKeyboard()
    shared = SharedKeyboard(board)
    tilt = KeyInjector(shared)
    pad = KeyInjector(shared)
    tilt.sync(["w"])
    pad.sync(["w"])
    assert board.pressed == ["w"]
    pad.sync([])
    assert board.released == [], "tilt still holds W"
    tilt.sync([])
    assert board.released == ["w"]


def test_tap_does_not_lift_a_held_key():
    board = FakeKeyboard()
    shared = SharedKeyboard(board)
    tilt = KeyInjector(shared)
    voice = KeyInjector(shared)
    tilt.sync(["w"])
    voice.tap(["w"])
    assert board.pressed == ["w"] and board.released == []
    voice.tap(["space"])
    assert board.pressed == ["w", "space"] and board.released == ["space"]


def test_release_all_on_one_injector_leaves_the_others_keys():
    board = FakeKeyboard()
    shared = SharedKeyboard(board)
    tilt = KeyInjector(shared)
    pad = KeyInjector(shared)
    tilt.sync(["a"])
    pad.sync(["a", "w"])
    pad.release_all()
    assert board.released == ["w"]
    assert shared.held == {"a": 1}


def test_stray_release_is_ignored():
    board = FakeKeyboard()
    shared = SharedKeyboard(board)
    shared.release("w")
    assert board.released == []


def test_app_state_gives_tilt_and_api_presses_the_same_keyboard(tmp_path):
    state = AppState(config_path=tmp_path / "config.json", adb=_adb(None))
    board = FakeKeyboard()
    state.keyboard = SharedKeyboard(board)
    bridge = SensorBridge(state)
    remote = RemotePresses(state)
    assert bridge.injector._controller is remote.injector._controller is state.keyboard
    bridge.injector.sync(["w"])
    remote.press("tilt-forward", "down")
    remote.press("tilt-forward", "up")
    assert board.released == [], "extension release must not lift the tilt hold"
    bridge.injector.sync([])
    assert board.released == ["w"]
