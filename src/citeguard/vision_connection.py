"""Independent persistent visual-model settings used by the UI and figure checks."""
import io
import math
import threading
from . import config
from .model_connection import read_private, write_private, validate

_LOCK = threading.RLock()


def current() -> dict:
    saved = read_private(config.DATA_DIR / "vision_connection.private.json")
    if saved:
        return saved
    return {"base_url": config.VL_ENDPOINT, "model": config.VL_MODEL, "api_key": config.VL_API_KEY,
            "timeout": config.VL_TIMEOUT, "enabled": bool(config.VL_ENDPOINT)}


def public() -> dict:
    data = current()
    return {"base_url": data["base_url"], "model": data["model"], "timeout": data["timeout"],
            "enabled": data["enabled"], "configured": bool(data["enabled"] and data["base_url"]),
            "key_configured": bool(data.get("api_key"))}


def prepare(payload: dict) -> dict:
    base, model, key = validate(payload.get("base_url", ""), payload.get("model", ""), payload.get("api_key", ""))
    try:
        timeout = float(payload.get("timeout", 120))
    except (TypeError, ValueError):
        raise ValueError("超时时间应为 15–300 秒")
    if not math.isfinite(timeout) or not 15 <= timeout <= 300:
        raise ValueError("超时时间应为 15–300 秒")
    old = current()
    if not key and payload.get("clear_key") is not True and old["base_url"].rstrip("/") == base:
        key = old.get("api_key", "")
    if payload.get("clear_key") is True:
        key = ""
    return {"base_url": base, "model": model, "api_key": key, "timeout": timeout,
            "enabled": payload.get("enabled") is not False}


def save(payload: dict) -> dict:
    with _LOCK:
        data = prepare(payload)
        key = data.pop("api_key")
        write_private(config.DATA_DIR / "vision_connection.private.json", data, key)
    return {"ok": True, **public()}


def probe(payload: dict) -> dict:
    from PIL import Image, ImageDraw
    from .figure_check import check_figure
    settings = prepare(payload)
    settings["enabled"] = True
    image = Image.new("RGB", (240, 160), "white")
    draw = ImageDraw.Draw(image)
    draw.rectangle((40, 90, 90, 130), fill="blue")
    draw.rectangle((140, 40, 190, 130), fill="blue")
    draw.text((60, 138), "A", fill="black")
    draw.text((160, 138), "B", fill="black")
    output = io.BytesIO()
    image.save(output, format="PNG")
    return check_figure(output.getvalue(), "image/png", "Bar B is taller than bar A.", connection_override=settings)
