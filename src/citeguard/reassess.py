"""Reparse a saved paper without inventing or silently re-running online verdicts."""
from dataclasses import fields
from .reference_parser import parse_reference_list, parse_intext_citations
from .pdf_extract import split_references
from .metadata_verify import Candidate, VerifyResult, _score_candidate, _field_mismatches
from .gbt7714 import check_reference_list, citation_consistency
from .report import build_report
from .paper_identity import extract_identity
from .health import compute_health
from .support import build_claims
from .report_charts import build_charts


def reassess_report(old: dict, text: str, filename: str, pdf_path: str | None = None) -> dict:
    body, bibliography = split_references(text)
    if not bibliography:
        raise ValueError("没有可靠定位参考文献表，保留原报告")
    refs = parse_reference_list(bibliography)
    if not refs:
        raise ValueError("没有解析出参考文献，保留原报告")
    candidates = []
    allowed = {field.name for field in fields(Candidate)}
    for item in old.get("references", []):
        best = (item.get("verify") or {}).get("best") or {}
        if best.get("title"):
            candidates.append(Candidate(**{k: v for k, v in best.items() if k in allowed}))
    verification = []
    for ref in refs:
        acceptable = []
        for candidate in candidates:
            similarity, year_match, author_match = _score_candidate(ref, candidate)
            if similarity >= .95 and (not ref.year or not candidate.year or year_match) and (not ref.authors or not candidate.authors or author_match > 0):
                acceptable.append((similarity, year_match, author_match, candidate))
        if acceptable:
            ts, ym, am, best = max(acceptable, key=lambda item: item[0])
            mismatches = _field_mismatches(ref, best)
            verification.append(VerifyResult(status="Minor" if mismatches else "Exact", best=best, title_sim=ts, year_match=ym, author_match=am,
                                             mismatches=mismatches, sources=[best.source], notes=["重新解析后与已有题录重新匹配；本次未重新联网确认。"] ))
        else:
            verification.append(VerifyResult(status="Unknown", notes=["重新解析后尚未取得足以确认同篇论文的题录；需要重新联网核验，不计为论文错误。"], sources=[]))
    intext = parse_intext_citations(body)
    claims = build_claims(body, intext, refs)
    support = [{"label": "not_checked", "confidence": 0., "evidence": "", "claim": claims.get(ref.index, ""),
                "reason": "解析和规则已更新；本次只复核结构与已有题录，未调用模型重新判定。"} for ref in refs]
    report = build_report(filename, body, refs, verification, check_reference_list(refs), intext, support,
                          {"judged": 0, "judge_available": False, "reassessment": True}, citation_consistency(refs, intext))
    from .pipeline import _citations_payload, _attach_cited_in
    report.update(job_id=old.get("job_id"), paper=extract_identity(text, filename),
                  input_meta=old.get("input_meta"), run_config={**(old.get("run_config") or {}), "reassessment_only": True},
                  reassessment={"previous_generated_at": old.get("generated_at"), "online_rerun": False, "model_rerun": False,
                                "note": "重新提取文字、解析题录并应用自适应规则；仅复用可靠同篇题录，未重新联网或调用模型。"})
    report["citations"] = _citations_payload(body, refs, pdf_path=pdf_path)
    _attach_cited_in(report)
    report["charts"] = build_charts(report)
    report["health"] = compute_health(report)
    return report
