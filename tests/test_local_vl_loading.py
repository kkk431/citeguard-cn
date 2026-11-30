"""Exercise the real loader without installing GPU dependencies on the web host."""
import ast
import sys
import threading
import types
from pathlib import Path
import pytest


def loader(monkeypatch, fail_processor=False):
    calls = {"weights": 0, "fail": fail_processor}
    processor = object()
    model = types.SimpleNamespace()
    model.eval = lambda: model
    def load_processor(*a, **kw):
        if calls["fail"]:
            raise ImportError("torchvision missing")
        return processor
    def load_model(*a, **kw):
        calls["weights"] += 1
        return model
    fake = types.ModuleType("transformers")
    fake.Qwen3VLForConditionalGeneration = types.SimpleNamespace(from_pretrained=load_model)
    monkeypatch.setitem(sys.modules, "transformers", fake)
    tree = ast.parse(Path("scripts/local_vl_server.py").read_text(encoding="utf-8"))
    functions = [node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name in {"_load", "health", "models"}]
    for function in functions:
        function.decorator_list = []
    scope = {"_model": None, "_processor": None, "_load_lock": threading.Lock(), "MODEL_PATH": "weights", "MODEL_NAME": "qwen3-vl-8b",
             "AutoConfig": types.SimpleNamespace(from_pretrained=lambda _: types.SimpleNamespace(architectures=["Qwen3VLForConditionalGeneration"])),
             "AutoProcessor": types.SimpleNamespace(from_pretrained=load_processor), "torch": types.SimpleNamespace(bfloat16="bf16")}
    exec(compile(ast.Module(body=functions, type_ignores=[]), "scripts/local_vl_server.py", "exec"), scope)
    return scope, calls


def test_processor_failure_never_publishes_half_initialized_model(monkeypatch):
    scope, calls = loader(monkeypatch, fail_processor=True)
    with pytest.raises(ImportError):
        scope["_load"]()
    assert scope["_model"] is scope["_processor"] is None
    assert not scope["health"]()["loaded"]
    assert calls["weights"] == 0
    calls["fail"] = False
    scope["_load"]()
    assert scope["health"]()["loaded"]
    scope["_load"]()
    assert calls["weights"] == 1


def test_model_listing_uses_configured_name(monkeypatch):
    scope, _ = loader(monkeypatch)
    assert scope["models"]()["data"][0]["id"] == "qwen3-vl-8b"
