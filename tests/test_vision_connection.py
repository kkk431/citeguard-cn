import json
import pytest
from citeguard import config, vision_connection as vision, figure_check


@pytest.fixture
def storage(monkeypatch, tmp_path):
    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    monkeypatch.setattr(config, "VL_ENDPOINT", "")
    return tmp_path


def test_saved_configuration_is_immediately_used_by_figure_checks(storage, monkeypatch):
    vision.save({"base_url": "http://127.0.0.1:18099/v1", "model": "qwen3-vl-8b", "api_key": "secret-vision", "timeout": 120})
    assert figure_check.available()
    calls = []
    class Response:
        status_code = 200
        def json(self): return {"choices": [{"message": {"content": '{"verdict":"supported","reason":"B is taller"}'}}]}
    def post(url, **kwargs):
        calls.append((url, kwargs));return Response()
    monkeypatch.setattr(figure_check.requests, "post", post)
    result = figure_check.check_figure(b"image", "image/png", "Bar B is taller than bar A.")
    assert result["ok"] and result["model"] == "qwen3-vl-8b"
    assert calls[0][0] == "http://127.0.0.1:18099/v1/chat/completions"
    assert calls[0][1]["timeout"] == 120
    assert calls[0][1]["headers"]["Authorization"] == "Bearer secret-vision"
    assert "secret-vision" not in json.dumps(vision.public())
    assert vision.current()["api_key"] == "secret-vision"


def test_disabling_preserves_settings_and_does_not_change_text_model(storage):
    from citeguard.support import judge_endpoint
    before = judge_endpoint()
    payload = {"base_url": "http://127.0.0.1:18099/v1", "model": "qwen3-vl-8b", "api_key": "vision-secret"}
    vision.save(payload)
    vision.save({**payload, "api_key": "", "enabled": False})
    assert not figure_check.available()
    assert vision.current()["api_key"] == "vision-secret"
    assert judge_endpoint() == before
    vision.save({**payload, "api_key": "", "clear_key": True})
    assert not vision.public()["key_configured"]


def test_probe_sends_an_image_without_saving_or_changing_current_endpoint(storage, monkeypatch):
    seen = []
    def check(image, mime, claim, context="", connection_override=None):
        assert image.startswith(b"\x89PNG")
        assert mime == "image/png" and "Bar B" in claim
        seen.append(connection_override)
        return {"ok": True, "verdict": "supported", "latency_ms": 2}
    monkeypatch.setattr(figure_check, "check_figure", check)
    assert vision.probe({"base_url": "http://127.0.0.1:18099/v1", "model": "qwen3-vl-8b"})["ok"]
    assert not figure_check.available()
    assert seen[0]["model"] == "qwen3-vl-8b"
    assert not (storage / "vision_connection.private.json").exists()


def test_key_is_not_carried_to_another_vision_endpoint(storage):
    vision.save({"base_url": "https://first.example/v1", "model": "vision", "api_key": "secret"})
    assert vision.prepare({"base_url": "https://second.example/v1", "model": "vision"})["api_key"] == ""


def test_invalid_timeout_is_rejected(storage):
    with pytest.raises(ValueError, match="15–300"):
        vision.save({"base_url": "http://localhost/v1", "model": "vision", "timeout": "nan"})


def test_figure_status_uses_saved_model_and_timeout(storage):
    from web.app import figure_status

    vision.save({"base_url": "http://localhost/v1", "model": "custom-vision", "timeout": 175})
    status = figure_status()
    assert status["available"] is True
    assert status["model"] == "custom-vision"
    assert status["timeout_seconds"] == 175
    assert "localhost" not in json.dumps(status)
