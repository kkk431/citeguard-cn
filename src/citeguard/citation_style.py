"""Detect when a document's bibliography can be checked against GB/T rules."""
import re


def assess_style(refs) -> dict:
    rows = [r if isinstance(r, dict) else r.to_dict() for r in refs]
    total = len(rows)
    lncs = sum(1 for r in rows if (r.get("extra") or {}).get("format") == "lncs" or re.search(r"\.\s*:\s*\S", r.get("raw", "")))
    gbt = sum(1 for r in rows if re.search(r"\[(?:J|M|C|D|R|S|P|EB|DB|DS|CP|N|A)(?:/OL)?\]", r.get("raw", ""), re.I))
    apa = sum(1 for r in rows if re.search(r"^.{3,200}?\((?:19|20)\d{2}\)\.\s*", r.get("raw", "")))
    ieee = sum(1 for r in rows if re.search(r'[“"].{8,300}?[”"]', r.get("raw", "")) and re.search(r"\b(?:19|20)\d{2}\b", r.get("raw", "")))
    threshold = max(1, total * .6)
    if lncs >= threshold:
        style, label = "lncs", "LNCS / Springer 作者—题名格式"
    elif gbt >= max(1, total * .5):
        style, label = "gbt", "GB/T 文献类型标识格式"
    elif apa >= threshold:
        style, label = "apa", "作者—年份格式"
    elif ieee >= threshold:
        style, label = "ieee", "IEEE 类引号题名格式"
    else:
        style, label = "unknown", "未确定的引用格式"
    applicable = style != "unknown"
    return {"style": style, "label": label, "compliance_applicable": applicable,
            "gbt_rules_applicable": style == "gbt", "order_check_applicable": style == "gbt", "detected": {"lncs": lncs, "gbt": gbt, "author_year": apa, "ieee": ieee},
            "note": "按 GB/T 模板检查" if style == "gbt" else "按识别格式检查结构完整性，不套用 GB/T 类型码、出版地等要求。" if applicable else "格式不确定，暂缓格式评分；字段解析异常需先核对原文。"}
