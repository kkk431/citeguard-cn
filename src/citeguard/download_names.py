"""Readable, filesystem-safe Unicode download names and HTTP headers."""
import re
import unicodedata
from datetime import datetime, timezone, timedelta
from urllib.parse import quote


def download_name(source: str, kind: str, extension: str, job_id: str = "", timestamp: str = "") -> str:
    source = re.split(r"[/\\]", str(source or ""))[-1]
    source = re.sub(r"\.(?:pdf|docx?|txt|md)$", "", source, flags=re.I)
    source = "".join(c for c in unicodedata.normalize("NFKC", source) if unicodedata.category(c) not in {"Cc", "Cf"})
    source = re.sub(r'[<>:"/\\|?*]', "_", source)
    source = re.sub(r"\s+", " ", source).strip(" ._")[:48].rstrip(" .") or "论文"
    try:
        instant = datetime.fromisoformat(str(timestamp).replace("Z", "+00:00"))
    except (ValueError, TypeError):
        instant = datetime.now(timezone(timedelta(hours=8)))
    stamp = instant.strftime("%Y%m%d-%H%M%S")
    identifier = re.sub(r"[^a-zA-Z0-9_-]", "", job_id)[:12]
    extension = re.sub(r"[^a-zA-Z0-9.]", "", extension).lstrip(".")
    return f"{source}_{kind}_{stamp}" + (f"_{identifier}" if identifier else "") + (f".{extension}" if extension else "")


def attachment_header(filename: str) -> str:
    # ASCII fallback for old clients; modern browsers use the full UTF-8 name.
    extension = filename.rsplit(".", 1)[-1] if "." in filename else "dat"
    return f'attachment; filename="citeguard-export.{extension}"; filename*=UTF-8\'\'{quote(filename, safe="")}'
