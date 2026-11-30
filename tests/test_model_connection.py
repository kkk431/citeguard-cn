import json
import os
import pytest

from citeguard import model_connection as connection, config, model_registry, support


@pytest.fixture
def storage(monkeypatch, tmp_path):
    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    monkeypatch.setenv("CITEGUARD_MODEL_REGISTRY", str(tmp_path / "registry.json"))
    return tmp_path


def test_encrypted_roundtrip_and_live_endpoint(storage):
    secret = "test-sensitive-credential-do-not-display"
    connection.save("https://api.example.com/v1", "test-model", secret)
    assert connection.load()["api_key"] == secret
    assert support.judge_endpoint() == ("https://api.example.com/v1", "test-model", secret)
    assert support.judge_available()
    if os.name == "nt":
        assert secret not in connection._path().read_text()
        assert connection.load()["protection"] == "dpapi"
    import web.app as app
    public = json.dumps(app.api_models())
    assert secret not in public
    assert app.api_models()["current"]["key_configured"] is True


def test_blank_keeps_same_endpoint_key_and_clear_removes_it(storage):
    connection.save("https://first.example/v1", "model", "secret-value")
    connection.save("https://first.example/v1", "new-model", "")
    assert support.judge_endpoint()[2] == "secret-value"
    connection.save("https://second.example/v1", "new-model", "")
    assert support.judge_endpoint()[2] == ""
    connection.save("https://second.example/v1", "model", "another-secret")
    connection.save("https://second.example/v1", "model", "", clear_key=True)
    assert connection.load()["api_key"] == ""
    assert not support.judge_available()


def test_probe_uses_saved_scoped_key_without_exposing_provider_errors(storage, monkeypatch):
    connection.save("https://first.example/v1", "model", "secret-value")
    calls = []
    class Response:
        status_code = 401
    def post(url, **kwargs):
        calls.append((url, kwargs))
        return Response()
    import requests
    monkeypatch.setattr(requests, "post", post)
    result = connection.probe("https://first.example/v1", "model")
    assert calls[-1][1]["headers"]["Authorization"] == "Bearer secret-value"
    assert calls[-1][1]["allow_redirects"] is False
    assert "secret-value" not in json.dumps(result)
    connection.probe("https://second.example/v1", "model")
    assert "Authorization" not in calls[-1][1]["headers"]


def test_probe_success_uses_actual_model_call(storage, monkeypatch):
    import requests
    class Response:
        status_code = 200
        def json(self): return {"choices": [{"message": {"content": "OK"}}]}
    monkeypatch.setattr(requests, "post", lambda *a, **kw: Response())
    assert connection.probe("https://api.example/v1", "model", "key")["ok"]


@pytest.mark.parametrize("url", ["file:///local", "https://user:password@example.com/v1", "https://example.com/v1?key=secret", "https://example.com/v1/chat/completions"])
def test_rejects_invalid_base_urls(storage, url):
    with pytest.raises(ValueError):
        connection.save(url, "model", "key")


def test_rejects_whitespace_inside_api_key(storage):
    with pytest.raises(ValueError, match="空格或换行"):
        connection.save("https://api.example/v1", "model", "sk-broken key")
