import io
import pytest

from citeguard import fulltext as ft


def document():
    return {"pages": [{"page": 3, "text": "Our renderer achieves 30 FPS on the Tanks dataset. The GPU was an RTX 3090.",
                       "tables": [{"index": 1, "text": "Table 2. Tanks results\nMethod | FPS | PSNR\nOurs | 30 | 28.5"}]}],
            "source_url": "https://arxiv.org/pdf/example", "total_pages": 8, "truncated": False}


def test_passage_search_retains_page_and_table():
    selected = ft.select_passages(document(), "Our method achieves 30 FPS with PSNR 28.5 on Tanks")
    assert selected and all(p["page"] == 3 for p in selected)
    assert any(p["kind"] == "table" and "PSNR" in p["text"] for p in selected)
    assert len("\n\n".join(p["text"] for p in selected)) <= 1800


def test_download_checks_redirect_targets(monkeypatch):
    class Response:
        status_code = 302
        headers = {"Location": "http://127.0.0.1/private"}
        def __enter__(self): return self
        def __exit__(self, *args): pass
    checked = []
    def guard(url):
        checked.append(url)
        return ("127.0.0.1" not in url, "private URL")
    monkeypatch.setattr(ft, "_url_host_is_public", guard)
    monkeypatch.setattr(ft.requests, "get", lambda *a, **k: Response())
    with pytest.raises(ValueError, match="private URL"):
        ft._download_pdf("https://public.example/paper.pdf")
    assert len(checked) == 2


def test_retrieval_caches_fulltext_and_falls_back_explicitly(monkeypatch, tmp_path):
    monkeypatch.setattr(ft.config, "SUPPORT_FULLTEXT", True)
    monkeypatch.setattr(ft.config, "OFFLINE", False)
    monkeypatch.setattr(ft.config, "CACHE_DIR", tmp_path)
    monkeypatch.setattr(ft, "_locations", lambda *a: ["https://arxiv.org/pdf/example"])
    monkeypatch.setattr(ft, "_download_pdf", lambda *a: b"PDF")
    monkeypatch.setattr(ft, "_parse_pdf", lambda *a: document())
    result = ft.retrieve_evidence("renderer 30 FPS", "Paper title")
    assert result["level"] == "fulltext" and result["passages"][0]["page"] == 3
    monkeypatch.setattr(ft, "_download_pdf", lambda *a: pytest.fail("Should use cache"))
    assert ft.retrieve_evidence("renderer 30 FPS", "Paper title")["level"] == "fulltext"
    monkeypatch.setattr(ft, "_locations", lambda *a: [])
    fallback = ft.retrieve_evidence("claim", "Different title", abstract="Original abstract")
    assert fallback["level"] == "abstract" and not fallback["passages"]


def test_judge_quotes_are_located_and_unverified_numbers_downgraded(monkeypatch):
    evidence = {"level": "fulltext", "text": document()["pages"][0]["text"],
                "passages": [{"page": 3, "kind": "text", "text": document()["pages"][0]["text"]}],
                "source_url": document()["source_url"], "retrieval_status": "retrieved", "limitation": "Limited retrieval"}
    monkeypatch.setattr(ft, "retrieve_evidence", lambda *a, **k: evidence)
    def judge(*a):
        return {"label": "support", "confidence": .98, "reason": "Result", "evidence": "Our renderer achieves 30 FPS on the Tanks dataset."}
    result = ft.judge_cited_evidence("Our renderer achieves 30 FPS", "Title", judge=judge)
    assert result["label"] == "support"
    assert result["evidence_locations"][0]["page"] == 3
    result = ft.judge_cited_evidence("Our renderer achieves 90 FPS", "Title", judge=judge)
    assert result["label"] == "partial" and result["numeric"]["missing"]
    bad = lambda *a: {"label": "support", "evidence": "This sentence was invented by the model.", "confidence": .99}
    assert ft.judge_cited_evidence("renderer", "Title", judge=bad)["label"] == "partial"


def test_pdf_identity_and_table_extraction(monkeypatch):
    import pdfplumber
    class Page:
        def extract_tables(self): return [[["Method", "FPS"], ["Ours", "30"]]]
    class PDF:
        pages = [Page()]
        def __enter__(self): return self
        def __exit__(self, *args): pass
    monkeypatch.setattr(pdfplumber, "open", lambda _: PDF())
    from citeguard import pdf_extract
    monkeypatch.setattr(pdf_extract, "_page_text", lambda _: "A Verified Rendering Paper\nOur renderer achieves 30 FPS.")
    parsed = ft._parse_pdf(b"PDF", "A Verified Rendering Paper")
    assert "Ours | 30" in parsed["pages"][0]["tables"][0]["text"]
    with pytest.raises(ValueError, match="未确认论文题名"):
        ft._parse_pdf(b"PDF", "A Different Medical Paper")


def test_pipeline_can_use_fulltext_without_abstract(monkeypatch):
    from citeguard import pipeline
    from citeguard.reference_parser import Reference
    from citeguard.metadata_verify import Candidate, VerifyResult
    monkeypatch.setattr(pipeline.config, "SUPPORT_FULLTEXT", True)
    monkeypatch.setattr(pipeline.config, "OFFLINE", False)
    monkeypatch.setattr(pipeline, "judge_available", lambda: True)
    monkeypatch.setattr(pipeline, "build_claims", lambda *a: {1: "Renderer achieves 30 FPS"})
    calls = []
    def run(*args, **kwargs):
        calls.append(args)
        return {"label": "partial", "confidence": .7, "reason": "Test", "evidence": "30 FPS", "evidence_level": "fulltext"}
    monkeypatch.setattr(ft, "judge_cited_evidence", run)
    reference = Reference(raw="Original", index=1, title="A Rendering Paper")
    verified = VerifyResult(status="Exact", title_sim=1, best=Candidate(source="arxiv", title="A Rendering Paper", url="https://arxiv.org/abs/example"))
    results, meta = pipeline._judge_support("Body", [], [reference], [verified], 1, lambda *a: None)
    assert calls and results[0]["evidence_level"] == "fulltext"
    assert meta["judged"] == 1
