from citeguard import paper_lookup as lookup
from citeguard.metadata_verify import Candidate
from citeguard.ocr import _reading_order
from citeguard.paper_graph import build_graph


def test_lookup_preserves_original_abstract_and_rejects_wrong_paper(monkeypatch):
    monkeypatch.setattr(lookup.config, "OFFLINE", False)
    monkeypatch.setattr(lookup, "search_openalex", lambda _: [Candidate(source="openalex", title="Wrong paper", abstract="Wrong abstract", year=2020)])
    monkeypatch.setattr(lookup, "search_crossref", lambda _: [])
    monkeypatch.setattr(lookup, "search_arxiv", lambda _: [Candidate(source="arxiv", title="Neural Point-Based Graphics", abstract="Original abstract text.", year=2020, url="https://arxiv.org/abs/1234.12345")])
    result = lookup.lookup_paper("Neural Point-Based Graphics", year=2020)
    assert result["paper"]["abstract"] == "Original abstract text."
    assert result["paper"]["source"] == "arxiv"
    assert result["generated"] is False
    assert not next(c for c in result["candidates"] if c["source"] == "openalex")["accepted"]
    assert lookup.lookup_paper("Neural Point-Based Graphics", year=2010)["paper"] is None


def test_ocr_two_columns_are_not_interleaved():
    def box(x, y, text):
        return [[[x, y], [x+400, y], [x+400, y+10], [x, y+10]], text, .99]
    rows = [item for i in range(10) for item in (box(40, 60+i*20, f"left{i}"), box(550, 60+i*20, f"right{i}"))]
    ordered = _reading_order(rows, 1000)
    assert [item[1] for item in ordered] == [f"left{i}" for i in range(10)] + [f"right{i}" for i in range(10)]
    assert _reading_order(rows[:4], 1000) == rows[:4]


def test_graph_flags_citation_tail_and_applies_confirmed_metadata():
    report = {"references": [{"raw": "Full reference text", "parsed": {"title": "A paper title. ACM Trans. Graph. 2022. 15 pages"}}]}
    node = build_graph(report, "paper.pdf")["nodes"][1]
    assert node["title_missing"] and node["title_suspect"]
    assert node["raw"] == "Full reference text"
    updated = build_graph(report, "paper.pdf", {"ref-1": {"title": "A paper title", "abstract": "Original.", "title_missing": False, "title_suspect": False}})
    assert updated["nodes"][1]["title"] == "A paper title"
    assert not updated["nodes"][1]["title_missing"]


def test_arxiv_returns_source_summary(monkeypatch):
    from citeguard import metadata_verify as metadata
    xml = '<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>https://arxiv.org/abs/1234.56789</id><title>Test paper</title><published>2020-01-01</published><summary>Original abstract. Second sentence.</summary></entry></feed>'
    monkeypatch.setattr(metadata, "_cached_text", lambda *a, **kw: xml)
    assert metadata.search_arxiv("Test paper")[0].abstract == "Original abstract. Second sentence."
    assert metadata._arxiv_by_id("1234.56789")[0].abstract == "Original abstract. Second sentence."
