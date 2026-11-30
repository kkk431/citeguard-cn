"""Local API connection settings. Windows secrets use per-user DPAPI."""
import base64
import ctypes
import json
import os
import tempfile
import threading
from urllib.parse import urlparse

from . import config

_LOCK = threading.RLock()


def _path():
    return config.DATA_DIR / "model_connection.private.json"


def _same_base(left: str, right: str) -> bool:
    if left.rstrip("/") == right.rstrip("/"):
        return True
    a, b = urlparse(left), urlparse(right)
    return a.netloc == b.netloc == "api.deepseek.com" and a.scheme == b.scheme == "https" and a.path.rstrip("/") in {"", "/v1"} and b.path.rstrip("/") in {"", "/v1"}


def _crypt(value: bytes, decrypt=False) -> bytes:
    from ctypes import wintypes
    class Blob(ctypes.Structure):
        _fields_ = [("size", wintypes.DWORD), ("data", ctypes.POINTER(ctypes.c_byte))]
    buffer = ctypes.create_string_buffer(value)
    incoming = Blob(len(value), ctypes.cast(buffer, ctypes.POINTER(ctypes.c_byte)))
    outgoing = Blob()
    function = ctypes.windll.crypt32.CryptUnprotectData if decrypt else ctypes.windll.crypt32.CryptProtectData
    if not function(ctypes.byref(incoming), None, None, None, None, 1, ctypes.byref(outgoing)):
        raise OSError("无法访问本机加密存储")
    try:
        return ctypes.string_at(outgoing.data, outgoing.size)
    finally:
        ctypes.windll.kernel32.LocalFree(outgoing.data)


def load() -> dict:
    return read_private(_path())


def read_private(path) -> dict:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        secret = base64.b64decode(data.pop("secret", ""))
        data["api_key"] = (_crypt(secret, True) if data.get("protection") == "dpapi" else secret).decode()
        return data
    except (OSError, ValueError, KeyError):
        return {}


def write_private(path, data: dict, api_key: str):
    protection = "dpapi" if os.name == "nt" else "file-permissions"
    secret = _crypt(api_key.encode()) if os.name == "nt" else api_key.encode()
    data = {**data, "protection": protection, "secret": base64.b64encode(secret).decode()}
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as stream:
        os.chmod(stream.name, 0o600)
        json.dump(data, stream)
        temporary = stream.name
    os.replace(temporary, path)
    return protection


def validate(base_url, model, api_key):
    if not all(isinstance(v, str) for v in (base_url, model, api_key)):
        raise ValueError("接口地址、模型名和密钥必须是文本")
    base_url, model, api_key = base_url.strip().rstrip("/"), model.strip(), api_key.strip()
    parsed = urlparse(base_url)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment or len(base_url)>2048:
        raise ValueError("请输入完整的 http/https 接口地址，不含账号、查询参数或片段")
    if base_url.endswith(("/chat/completions", "/models")):
        raise ValueError("接口地址只需填到 /v1 等基础路径，请去掉 /chat/completions 或 /models")
    if any(char.isspace() for char in api_key):
        raise ValueError("密钥含空格或换行，请从服务商后台完整复制原始密钥")
    if not model or len(model)>200 or len(api_key)>4096:
        raise ValueError("模型名或密钥格式不正确")
    return base_url, model, api_key


def save(base_url: str, model: str, api_key: str = "", clear_key=False) -> dict:
    base_url, model, api_key = validate(base_url, model, api_key)
    if clear_key:
        api_key = ""
    with _LOCK:
        old = load()
        if not api_key and not clear_key and _same_base(old.get("base_url", ""), base_url):
            api_key = old.get("api_key", "")
        protection = "dpapi" if os.name == "nt" else "file-permissions"
        secret = _crypt(api_key.encode()) if os.name == "nt" else api_key.encode()
        data = {"base_url": base_url, "model": model, "protection": protection, "secret": base64.b64encode(secret).decode()}
        path = _path()
        path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as stream:
            os.chmod(stream.name, 0o600)
            json.dump(data, stream)
            temporary = stream.name
        os.replace(temporary, path)
        from . import model_registry
        registry = model_registry.load_registry()
        models = [m for m in registry["models"] if m["id"] != "user-api"]
        models.append({"id": "user-api", "label": "我的 API", "base_url": base_url, "model": model, "source": "hosted", "license": "按服务商条款", "note": "网页配置", "audit_style": "auto"})
        model_registry.save_registry(models, "user-api")
    return {"ok": True, "key_configured": bool(api_key), "protection": protection}


def key_for(base_url: str) -> str:
    saved = load()
    return saved.get("api_key", "") if _same_base(saved.get("base_url", ""), base_url) else ""


def probe(base_url: str, model: str, api_key: str = "") -> dict:
    import requests
    import time
    base_url, model, api_key = validate(base_url, model, api_key)
    api_key = api_key or key_for(base_url)
    base_url, model, api_key = validate(base_url, model, api_key)
    started = time.monotonic()
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = "Bearer " + api_key
    try:
        response = requests.post(base_url + "/chat/completions", headers=headers,
                                 json={"model": model, "messages": [{"role": "user", "content": "Reply OK"}], "max_tokens": 8},
                                 timeout=15, allow_redirects=False)
        if response.status_code != 200:
            message = {401: "密钥无效或未授权", 403: "当前密钥无权使用此接口", 404: "接口路径或模型名称不正确", 429: "额度不足或请求限流"}.get(response.status_code, "服务商未接受请求，请检查接口和模型")
            return {"ok": False, "error": message, "status": response.status_code}
        if not (response.json().get("choices") or []):
            return {"ok": False, "error": "接口已响应，但未返回标准模型结果"}
        return {"ok": True, "latency_ms": round((time.monotonic()-started)*1000), "model": model}
    except Exception:
        return {"ok": False, "error": "连接失败或超时，请检查接口地址和网络"}
