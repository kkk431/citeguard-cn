import re
from urllib.parse import unquote
from citeguard.download_names import download_name, attachment_header


def test_filename_identifies_paper_export_type_and_report_time():
    name = download_name("360Anything.pdf", "论文批注版", "pdf", "c29c096f5612", "2026-11-29T20:38:41")
    assert name == "360Anything_论文批注版_20261129-203841_c29c096f5612.pdf"
    header = attachment_header(name)
    assert "filename*=UTF-8''" in header
    assert unquote(header.split("UTF-8''")[1]) == name
    assert header.isascii()


def test_windows_paths_chinese_and_unsafe_characters_are_handled():
    name = download_name('C:\\papers\\中文论文:标题?.pdf', "引文核验报告", "html", "job-123", "2026-11-29")
    assert name.startswith("中文论文_标题_")
    assert not re.search(r'[<>:"/\\|?*\r\n]', name)
    assert "中文论文" in unquote(attachment_header(name))


def test_long_titles_and_same_named_reports():
    first = download_name("中文论文" * 60, "核验报告与证据包", "zip", "job1", "2026-11-29")
    second = download_name("中文论文" * 60, "核验报告与证据包", "zip", "job2", "2026-11-29")
    assert first != second
    assert len(first.encode("utf-8")) < 255


def test_report_response_has_readable_download_header(tmp_path, monkeypatch):
    import json
    import web.app as app
    root = tmp_path / "jobs" / "job123"
    root.mkdir(parents=True)
    report = {"input": "360Anything.pdf", "generated_at": "2026-11-29T20:38:41", "references": [], "stats": {}}
    (root / "report.json").write_text(json.dumps(report), encoding="utf-8")
    (root / "report.html").write_text("<html>Report</html>", encoding="utf-8")
    monkeypatch.setattr(app.config, "DATA_DIR", tmp_path)
    monkeypatch.setattr(app.manager, "get", lambda _: {"filename": "360Anything.pdf"})
    for format in ("html", "csv"):
        response = app.export_report("job123", format)
        header = unquote(response.headers["content-disposition"])
        assert "360Anything_引文核验" in header
        assert "20261129-203841" in header
