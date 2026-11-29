from citeguard.reference_parser import parse_reference
from citeguard.pdf_extract import split_references
from citeguard.paper_identity import extract_identity
from citeguard.paper_graph import build_graph


def test_lncs_title_is_not_cited_page_numbers():
    ref = parse_reference("2. Bińkowski, M., Sutherland, D.J., Arbel, M., Gretton, A.: Demystifying MMD GANs. In: ICLR (2018) 8, 23")
    assert ref.title == "Demystifying MMD GANs"
    assert ref.year == 2018
    assert ref.venue == "ICLR"
    assert len(ref.authors) == 4


def test_lncs_title_colon_remains_in_title():
    ref = parse_reference("4. Brooks, T., Holynski, A., Efros, A.A.: Instructpix2pix: Learning to follow image editing instructions. In: CVPR (2023) 22")
    assert ref.title == "Instructpix2pix: Learning to follow image editing instructions"
    assert ref.year == 2023


def test_appendix_stops_at_letter_plus_heading():
    text = "Body\nReferences\n" + "\n".join(f"{i}. Author, A.: Paper {i}. In: CVPR (2020)" for i in range(1, 14)) + "\nA Detailed Experimental Setup\nOur appendix contains experiments."
    _, refs = split_references(text)
    assert "Detailed Experimental" not in refs


def test_center_identity_and_duplicate_suppression():
    text = "A Research Paper: A Complete Title\nAlice Smith1, Bob Jones2\n1 Example University\nAbstract. We study panoramic generation.\nKeywords: Panorama\n1 Introduction\nBody"
    paper = extract_identity(text, "paper.pdf")
    assert paper["title"] == "A Research Paper: A Complete Title"
    assert paper["authors"] == ["Alice Smith", "Bob Jones"]
    assert paper["abstract"] == "We study panoramic generation."
    graph = build_graph({"paper": paper, "references": [{"parsed": {"title": paper["title"]}}]}, "paper.pdf")
    assert graph["total"] == 0
    assert graph["nodes"][0]["abstract"] == paper["abstract"]


def test_model_title_query_requires_source_words(monkeypatch):
    from citeguard import support
    from citeguard.paper_lookup import model_title_query
    monkeypatch.setattr(support, "judge_available", lambda: True)
    monkeypatch.setattr(support, "_chat_json", lambda *a, **kw: {"title": "A fabricated unrelated paper"})
    assert model_title_query("Smith: A real paper about rendering.") == ""
    monkeypatch.setattr(support, "_chat_json", lambda *a, **kw: {"title": "A real paper about rendering"})
    assert model_title_query("Smith: A real paper about rendering.") == "A real paper about rendering"
