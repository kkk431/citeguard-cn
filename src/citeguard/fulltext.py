"""Bounded open-access PDF retrieval with page-level evidence provenance."""
from __future__ import annotations

import hashlib
import io
import json
import re
import time
from pathlib import Path
from urllib.parse import urljoin, urlparse

import requests

from . import config
from .metadata_verify import _cached_json, _url_host_is_public, norm_title, title_sim

MAX_BYTES = 25 * 1024 * 1024
MAX_PAGES = 40
TIMEOUT = 12


def _read_page(page) -> str:
    from .pdf_extract import _page_text, _long_ascii_runs
    text = _page_text(page) or ""
    try:
        words = page.extract_words(x_tolerance=1)
        mid = page.width / 2
        left = [w for w in words if w["x1"] <= mid]
        right = [w for w in words if w["x0"] >= mid]
        crossing = [w for w in words if w["x0"] < mid < w["x1"]]
        # Keep the full-width title/author header intact above the columns.
        body_top = max((w["bottom"] for w in crossing), default=0) + (3 if crossing else 0)
        if min(len(left), len(right)) >= 40 and len(crossing) <= max(4, len(words)*.02) and body_top < page.height*.3:
            header = (page.crop((0, 0, page.width, body_top)).extract_text(x_tolerance=1) or "") if body_top else ""
            left_text = page.crop((0, body_top, mid, page.height)).extract_text(x_tolerance=1) or ""
            right_text = page.crop((mid, body_top, page.width, page.height)).extract_text(x_tolerance=1) or ""
            return header + "\n" + left_text + "\n" + right_text
        if _long_ascii_runs(text):
            alternate = page.extract_text(x_tolerance=1) or ""
            if _long_ascii_runs(alternate) < _long_ascii_runs(text):
                return alternate
    except Exception:
        pass
    return text


def _download_pdf(url: str) -> bytes:
    """Validate every redirect, cap time/bytes, and never fetch private URLs."""
    deadline = time.monotonic() + 45
    for _ in range(5):
        allowed, reason = _url_host_is_public(url)
        if not allowed:
            raise ValueError(reason)
        with requests.get(url, stream=True, allow_redirects=False, timeout=TIMEOUT,
                          headers={"User-Agent": config.USER_AGENT}) as response:
            if response.status_code in {301, 302, 303, 307, 308}:
                url = urljoin(url, response.headers.get("Location", ""))
                continue
            response.raise_for_status()
            if int(response.headers.get("Content-Length") or 0) > MAX_BYTES:
                raise ValueError("PDF 超过 25 MB 下载上限")
            data = bytearray()
            for chunk in response.iter_content(65536):
                if time.monotonic() > deadline:
                    raise TimeoutError("全文下载超过 45 秒")
                data.extend(chunk)
                if len(data) > MAX_BYTES:
                    raise ValueError("PDF 超过 25 MB 下载上限")
            if not bytes(data[:1024]).lstrip().startswith(b"%PDF-"):
                raise ValueError("来源未返回 PDF（可能需要登录或仅提供网页）")
            return bytes(data)
    raise ValueError("全文链接重定向过多")


def _locations(title: str, doi: str, url: str) -> list[str]:
    urls = []
    # An arXiv landing URL identifies a public PDF without scraping arbitrary HTML.
    if re.match(r"https?://(?:www\.)?arxiv\.org/(?:abs|pdf)/", url):
        urls.append(re.sub(r"/abs/", "/pdf/", url))
        return urls
    doi = doi.removeprefix("https://doi.org/")
    data = _cached_json("https://api.openalex.org/works/https://doi.org/" + doi) if doi else None
    works = [data] if data else []
    if not works and title:
        data = _cached_json("https://api.openalex.org/works", {"search": title, "per-page": 3})
        works = [w for w in (data or {}).get("results", []) if title_sim(title, w.get("title", "")) >= .95]
    for work in works:
        if title and title_sim(title, work.get("title", "")) < .9:
            continue
        for location in [work.get("best_oa_location"), work.get("primary_location"), *(work.get("locations") or [])]:
            if location and location.get("is_oa") and location.get("pdf_url"):
                urls.append(location["pdf_url"])
    if not urls and title:
        from .metadata_verify import search_arxiv
        for candidate in search_arxiv(title):
            if title_sim(title, candidate.title) >= .95 and re.match(r"https?://arxiv\.org/abs/", candidate.url):
                urls.append(candidate.url.replace("/abs/", "/pdf/"))
    return list(dict.fromkeys(urls))[:3]


def _parse_pdf(data: bytes, title: str) -> dict:
    import pdfplumber
    pages = []
    with pdfplumber.open(io.BytesIO(data)) as pdf:
        total = len(pdf.pages)
        first = _read_page(pdf.pages[0]) if total else ""
        # Never attach a repository's unrelated PDF to a citation silently.
        if len(norm_title(title)) < 12 or norm_title(title) not in norm_title(first[:12000]):
            raise ValueError("PDF 首页未确认论文题名，已跳过该全文")
        in_references = False
        for number, page in enumerate(pdf.pages[:MAX_PAGES], 1):
            text = _read_page(page)
            # Bibliography entries are not evidence for the paper's own results.
            if re.search(r"^\s*(?:Appendix|Supplementary|附录)\b", text, re.I | re.M):
                in_references = False
            heading = re.search(r"^\s*(?:\d+[.\s]+)?(?:References|Bibliography|参考文献)\s*$", text, re.I | re.M)
            if heading:
                text = text[:heading.start()]
            elif in_references:
                text = ""
            in_references = in_references or bool(heading)
            # CID text and scanned pages need OCR; do not judge them as readable text.
            from .pdf_extract import _looks_garbled
            if _looks_garbled(text):
                text = ""
            tables = []
            if text.strip():
                try:
                    for index, table in enumerate(page.extract_tables()[:8], 1):
                        rows = [" | ".join(str(cell or "").replace("\n", " ") for cell in row) for row in table[:60]]
                        if rows:
                            tables.append({"index": index, "text": "\n".join(rows)[:6000]})
                except Exception:
                    pass
            pages.append({"page": number, "text": text[:60000], "tables": tables})
    if not any(p["text"].strip() for p in pages):
        raise ValueError("开放全文为扫描件或文字层不可读，未将其用于判定")
    return {"pages": pages, "total_pages": total, "scanned_pages": len(pages), "truncated": total > MAX_PAGES}


def _tokens(text: str) -> set[str]:
    return set(re.findall(r"[a-z]{3,}|\d+(?:\.\d+)?|[\u4e00-\u9fff]{2}", text.lower())) - {"the", "and", "that", "with", "for", "this", "from"}


def select_passages(document: dict, claim: str, query: str = "") -> list[dict]:
    terms = _tokens(claim + " " + query)
    passages = []
    for page in document["pages"]:
        # Overlapping windows keep adjacent experiment conditions with the result.
        text = page["text"]
        chunks = [("text", text[i:i+850], None) for i in range(0, len(text), 650)]
        chunks += [("table", table["text"][i:i+850], table["index"]) for table in page["tables"] for i in range(0, len(table["text"]), 650)]
        for kind, excerpt, table_index in chunks:
            overlap = terms & _tokens(excerpt)
            score = len(overlap) + sum(1 for term in overlap if re.match(r"\d", term))
            if score > 0:
                captions = re.findall(r"(?:Table|Tab\.|表)\s*\d+[a-zA-Z]?", excerpt, re.I)
                passages.append({"page": page["page"], "kind": kind, "text": excerpt,
                                 "table_index": table_index, "table_labels": captions, "score": score})
    passages.sort(key=lambda item: item["score"], reverse=True)
    # Keep <= 1700 characters so the model's existing evidence-window limit
    # does not silently discard a selected page. Locations are separate metadata.
    selected, budget = [], 1700
    for item in passages:
        if any(item["page"] == old["page"] and item["kind"] == old["kind"] and item["text"][:100] in old["text"] for old in selected):
            continue
        if budget < 250:
            break
        item = {**item, "text": item["text"][:min(800, budget)]}
        selected.append(item)
        budget -= len(item["text"]) + 2
        if len(selected) == 3:
            break
    return selected


def retrieve_evidence(claim: str, title: str, doi: str = "", url: str = "", abstract: str = "") -> dict:
    fallback = {"level": "abstract" if abstract else "none", "text": abstract,
                "passages": [], "source_url": url, "retrieval_status": "unavailable",
                "limitation": "未取得可核对全文；摘要不能证明正文表格或未披露的实验数据。"}
    if config.OFFLINE or not getattr(config, "SUPPORT_FULLTEXT", True):
        return {**fallback, "retrieval_status": "disabled"}
    root = config.CACHE_DIR / "fulltext"
    key = hashlib.sha256((title + "|" + doi + "|" + url).encode()).hexdigest()
    slot = root / (key + ".json")
    document = None
    try:
        cached = json.loads(slot.read_text(encoding="utf-8"))
        if cached.get("version") == 3:
            document = cached
    except (OSError, ValueError):
        pass
    errors = []
    if document is None:
        try:
            urls = _locations(title, doi, url)
        except Exception as exc:
            return {**fallback, "errors": [str(exc)[:200]]}
        for pdf_url in urls:
            try:
                document = {**_parse_pdf(_download_pdf(pdf_url), title), "source_url": pdf_url, "version": 3}
                root.mkdir(parents=True, exist_ok=True)
                from .support import _write_json_atomic
                try:
                    _write_json_atomic(slot, document)
                except OSError:
                    pass  # A read-only cache must not discard usable evidence.
                break
            except Exception as exc:
                errors.append(str(exc)[:200])
    if not document:
        return {**fallback, "errors": errors}
    query = ""
    if re.search(r"[\u4e00-\u9fff]", claim):
        from .support import translate_query
        query = translate_query(claim)
    passages = select_passages(document, claim, query)
    if not passages:
        return {**fallback, "retrieval_status": "no_passage", "errors": errors,
                "limitation": "取得全文，但未检索到相关片段；不代表全文不存在该证据。"}
    return {"level": "fulltext", "text": "\n\n".join(p["text"] for p in passages), "passages": passages,
            "source_url": document["source_url"], "retrieval_status": "retrieved", "total_pages": document["total_pages"],
            "truncated": document["truncated"], "limitation": "基于检索片段判定，未穷尽全文；PDF 页码为文件页序。自动提取表格的行列及实验条件仍需核对。"}


def judge_cited_evidence(claim: str, title: str, doi: str = "", url: str = "", abstract: str = "", judge=None) -> dict:
    from .support import judge_support, apply_grounding, evidence_grounded
    from .numeric_check import check
    try:
        evidence = retrieve_evidence(claim, title, doi, url, abstract)
    except Exception as exc:
        evidence = {"level": "abstract" if abstract else "none", "text": abstract,
                    "passages": [], "source_url": url, "retrieval_status": "error",
                    "limitation": "全文取证失败，使用可用摘要；未完成全文数据核验。", "errors": [str(exc)[:200]]}
    result = (judge or judge_support)(claim, evidence["text"], title, doi) if evidence["text"] else None
    result = result or {"label": "not_checked", "confidence": 0., "reason": "未取得可用证据或判定模型不可用", "evidence": ""}
    result = apply_grounding(dict(result), evidence["text"])
    quote = result.get("evidence", "")
    locations = [p for p in evidence["passages"] if evidence_grounded(quote, p["text"])]
    numeric = check(claim, evidence["text"]).as_dict()
    result.update(evidence_level=evidence["level"], evidence_source=evidence["source_url"],
                  evidence_locations=locations, retrieved_passages=evidence["passages"],
                  retrieval_status=evidence["retrieval_status"], evidence_limitation=evidence["limitation"],
                  numeric=numeric, fulltext_errors=evidence.get("errors", []),
                  fulltext_truncated=evidence.get("truncated", False))
    if evidence["level"] == "fulltext" and result["label"] == "support" and (not evidence_grounded(quote, evidence["text"]) or not numeric["ok"]):
        result.update(label="partial", reason=result.get("reason", "") + "；证据原句或数值未完整核实，需人工复核")
    if evidence["level"] == "fulltext" and result["label"] == "contradict" and not evidence_grounded(quote, evidence["text"]):
        result.update(label="no_evidence", reason="模型未给出可在全文片段核对的矛盾证据，无法确认矛盾。",
                      grounding={"checked": True, "quote_found": False})
    return result
