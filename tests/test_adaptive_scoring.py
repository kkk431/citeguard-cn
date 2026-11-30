from citeguard.reference_parser import parse_reference_list, parse_intext_citations
from citeguard.citation_style import assess_style
from citeguard.gbt7714 import check_reference_list, citation_consistency
from citeguard.pdf_extract import split_references
from citeguard.citation_anchor import extract_citations


def test_lncs_uses_structure_rules_instead_of_gbt_markers():
    refs = parse_reference_list("1. Smith, A., Jones, B.: A proper research title. In: CVPR (2021) 3, 24\n2. Brown, C.: Another research title. In: ECCV (2022) 6")
    assert assess_style(refs)["style"] == "lncs"
    results = check_reference_list(refs)
    assert all(r.applicable and r.score == 100 for r in results)
    assert not any(issue.field == "doc_type" for r in results for issue in r.issues)
    consistency = citation_consistency(refs, parse_intext_citations("Earlier [2]. Later [1]."))
    assert consistency["order_inversions"] == 0
    assert consistency["order_check_applicable"] is False


def test_math_intervals_are_not_citation_numbers_in_either_parser():
    text = "The value t∈[0,1]. The interval [1,2] is used. Prior work [3,4] is relevant."
    assert [c.numbers for c in parse_intext_citations(text) if c.kind == "numeric"] == [[3, 4]]
    assert [c.ref_numbers for c in extract_citations(text)] == [[3, 4]]


def test_appendix_citations_remain_in_body_after_bibliography_split():
    text = "Introduction [1].\nReferences\n" + "\n".join(f"{i}. Smith, A.: Research title {i}. In: CVPR (2020)" for i in range(1, 14)) + "\nA Additional Results\nAppendix comparison [13]."
    body, refs = split_references(text)
    assert "Appendix comparison [13]" in body
    assert "Additional Results" not in refs


def test_unknown_style_does_not_receive_gbt_penalties():
    refs = parse_reference_list("[1] Some undecodable reference without a known format")
    assert assess_style(refs)["style"] == "unknown"
    assert all(not r.applicable for r in check_reference_list(refs))


def test_source_failure_only_changes_coverage_not_known_reference_score():
    from citeguard.health import compute_health
    stats = {"total": 2, "Exact": 1, "Minor": 1, "Unknown": 0, "support": {"support": 2}}
    first = compute_health({"stats": stats, "references": [{}, {}]})
    second = compute_health({"stats": {**stats, "total": 10, "Unknown": 8}, "references": [{}]*10})
    assert first["dimensions"][0]["score"] == second["dimensions"][0]["score"]
    assert second["overall"] is None
    assert second["verification_coverage"] == .2


def test_ungrounded_model_labels_cannot_create_a_rating():
    from citeguard.health import compute_health
    stats = {"total": 1, "Exact": 1, "support": {"support": 1}}
    item = {"support": {"label": "support", "claim": "Claim", "evidence": "Invented quote", "grounding": {"quote_found": False}}}
    health = compute_health({"stats": stats, "references": [item]})
    assert health["overall"] is None and health["support_coverage"] == 0


def test_corporate_website_reference_keeps_its_original_title():
    from citeguard.reference_parser import parse_reference
    ref = parse_reference("61. polyhaven.com: HDRIs. https://polyhaven.com/hdris (accessed 09/2024) 21")
    assert ref.title == "HDRIs" and ref.authors == ["polyhaven.com"]
    assert ref.doc_type == "EB"
