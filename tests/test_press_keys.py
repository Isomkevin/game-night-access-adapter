"""Any game: the extension presses keys by name, not only the desktop app's racing mappings."""

from access_adapter.api import ApiService
from access_adapter.keys import KeyInjector, SharedKeyboard
from access_adapter.remote import RemotePresses
from tests.test_keys import FakeKeyboard
from tests.test_remote import Clock, _post, _remote


def test_keys_hold_until_up_and_expire_without_refresh(tmp_path):
    _state, remote, board, clock = _remote(tmp_path)
    result = remote.press_keys(["Space"], "down")
    assert result["keys"] == ["space"] and result["mapping"] == "keys:space"
    remote.press_keys(["space"], "down")
    assert board.pressed == ["space"]
    remote.press_keys(["space"], "up")
    assert board.released == ["space"]
    remote.press_keys(["left"], "down")
    clock.now += 3.0
    remote.expire()
    assert board.released == ["space", "left"], "unrefreshed hold is a lease, like mappings"


def test_keys_pulse_taps_and_bad_names_are_rejected(tmp_path):
    _state, remote, board, _clock = _remote(tmp_path)
    remote.press_keys(["enter"], "pulse")
    assert board.pressed == ["enter"] and board.released == ["enter"]
    for bad in ([], ["volume-up"], "w", ["a", "b", "c", "d", "e"]):
        try:
            remote.press_keys(bad, "pulse")
        except ValueError:
            continue
        raise AssertionError(f"{bad!r} should be rejected")


def test_key_press_shares_the_keyboard_with_a_mapping_on_the_same_key(tmp_path):
    state, remote, board, _clock = _remote(tmp_path)
    shared = SharedKeyboard(board)
    remote._injector = KeyInjector(shared)
    remote.press("tilt-forward", "down")  # W via the racing mapping
    remote.press_keys(["w"], "down")       # W via the platformer/any-game route
    remote.press_keys(["w"], "up")
    assert board.released == [], "W still held by the mapping"
    remote.press("tilt-forward", "up")
    assert board.released == ["w"]


def test_api_accepts_keys_and_still_accepts_mappings(tmp_path):
    state, remote, board, _clock = _remote(tmp_path)
    service = ApiService(state, port=0)
    service.start()
    try:
        status, body = _post(service, "/api/v1/press", {"keys": ["space"], "state": "pulse"}, origin="chrome-extension://abc")
        assert status == 200 and body["data"]["keys"] == ["space"]
        status, body = _post(service, "/api/v1/press", {"keys": ["nope"], "state": "pulse"}, origin="chrome-extension://abc")
        assert status == 400 and body["error"]["code"] == "INVALID_PAYLOAD"
        status, body = _post(service, "/api/v1/press", {"keys": ["space"], "state": "pulse"}, origin="https://evil.example")
        assert status == 403
        status, body = _post(service, "/api/v1/press", {"mapping": "tilt-forward", "state": "pulse"})
        assert status == 200
    finally:
        service.stop()
