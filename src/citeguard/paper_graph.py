"""Paper-centred graph from parsed report references and matched metadata."""
from __future__ import annotations

import math
import re
from collections import Counter


def _terms(text: str) -> Counter:
    text = (text or "").lower()
    words = re.findall(r"[a-z]{3,}|[\u4e00-\u9fff]", text)
    return Counter(words)


def similarity(a: str, b: str) -> float:
    left, right = _terms(a), _terms(b)
    denominator = math.sqrt(sum(v*v for v in left.values()) * sum(v*v for v in right.values()))
    return round(sum(v * right[k] for k, v in left.items()) / denominator, 4) if denominator else 0.0


def build_graph(report: dict, filename: str, overrides: dict | None = None) -> dict:
    paper = report.get("paper") or {}
    nodes = [{"id": "center", "title": paper.get("title") or filename or "当前论文", "kind": "center", "abstract": paper.get("abstract") or "",
              "authors": paper.get("authors") or [], "source": paper.get("source") or "上传论文", "status": "center",
              "doi": paper.get("doi", ""), "year": paper.get("year", ""), "url": paper.get("url", ""), "venue": paper.get("venue", "")}]
    from .metadata_verify import norm_title, title_sim
    from .reference_parser import parse_reference
    center_title = norm_title(nodes[0]["title"])
    seen = set()
    for item in report.get("references", []):
        parsed, verdict = item.get("parsed") or {}, item.get("verify") or {}
        best = verdict.get("best") or {}
        matched = verdict.get("status") in ("Exact", "Minor")
        metadata = best if matched else parsed
        title = str(metadata.get("title") or parsed.get("title") or "").strip()
        raw = item.get("raw") or ""
        if re.match(r"^\s*\((?:19|20)\d{2}\)\s*[,，]?\s*https?", raw):
            continue  # Continuation of the previous citation, not a new paper.
        appendix = re.search(r"\b[A-H]\s+(?:Detailed|Additional|Experimental|Supplementary|Implementation)\s+[A-Z]", raw)
        # Reparse older reports as well: the graph must not keep stale LNCS fields.
        reparsed = parse_reference(raw) if raw else None
        if reparsed and reparsed.extra.get("format") == "lncs":
            title = reparsed.title
            parsed = {**parsed, "title": title, "authors": reparsed.authors, "year": reparsed.year or parsed.get("year")}
            # An old verifier may have matched a page number such as "24".
            if norm_title(str(best.get("title") or "")) != norm_title(title):
                metadata, matched = parsed, False
            if best.get("title") and title_sim(title, best["title"]) >= .95 and (not reparsed.year or not best.get("year") or str(reparsed.year) == str(best["year"])):
                metadata, matched, title = best, True, best["title"]
        if center_title and len(center_title) > 12 and norm_title(title) == center_title:
            continue
        # A missing title must not turn a complete citation into a paper title.
        title_missing = not title
        title_suspect = bool(title and (len(title) > 220 or re.search(r"\b(?:In\s*Proceedings|ACM Trans\.|IEEE VGTC|https?[:/]|(?:19|20)\d{2}\.)", title, re.I) or re.fullmatch(r"[\d\W]+", title)))
        key = str(metadata.get("doi") or title or raw or f"entry-{len(nodes)}").strip().lower()
        if key in seen:
            continue
        seen.add(key)
        node = {k: metadata.get(k) or parsed.get(k) or "" for k in ("title", "doi", "year", "venue", "url")}
        node.update(id="ref-" + str(len(nodes)), title=title or "题名待核对", kind="reference",
                    title_missing=title_missing, raw=raw,
                    title_suspect=title_suspect, parsed_title=title,
                    authors=metadata.get("authors") or parsed.get("authors") or [], abstract=best.get("abstract", "") if matched else "",
                    source=best.get("source", "") if matched else "原稿解析（尚未匹配）",
                    status=verdict.get("status", "Unknown"), reference_index=item.get("index"))
        nodes.append(node)
        if title_suspect:
            node["title"] = "题名待核对"
            node["title_missing"] = True
        override = (overrides or {}).get(node["id"], {})
        if override.get("_reference_raw", raw) != raw:
            override = {}
        for field, value in override.items():
            if field in {"title", "authors", "year", "doi", "venue", "url", "abstract", "source", "title_missing", "title_suspect"}:
                node[field] = value
        if len(nodes) >= 201:
            break
        if appendix:
            break
    # Similarity is a lexical measure, never a fabricated citation.
    edges = []
    for i, node in enumerate(nodes[1:], 1):
        edges.append({"source": "center", "target": node["id"], "kind": "citation",
                      "weight": 0.0 if node["title_missing"] else similarity(nodes[0]["title"] + " " + nodes[0]["abstract"], node["title"] + " " + node["abstract"])})
        for other in nodes[1:i]:
            if node["title_missing"] or other["title_missing"]:
                continue
            weight = similarity(node["title"] + " " + node["abstract"],
                                other["title"] + " " + other["abstract"])
            if weight:
                edges.append({"source": other["id"], "target": node["id"],
                              "kind": "similarity", "weight": weight})
    return {"nodes": nodes, "edges": edges, "total": len(nodes) - 1,
            "notice": "实线为原稿参考文献关系；虚线为题名与已有摘要的词项相似度，并非互相引用。未匹配题录仍保留供核对。"}
