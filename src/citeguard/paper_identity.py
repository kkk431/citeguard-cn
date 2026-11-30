"""Extract the uploaded paper's identity from its own front matter."""
import re


def extract_identity(text: str, filename: str = "") -> dict:
    front = text[:14000]
    marker = re.search(r"\bAbstract\s*[.：:]?\s*|^摘要\s*[：:]?", front, re.I | re.M)
    title, authors, abstract = "", [], ""
    if marker:
        lines = [line.strip() for line in front[:marker.start()].splitlines() if line.strip()]
        split = next((i for i, line in enumerate(lines) if re.search(r"\w+\s+\w+\d[,，†*]|\b[A-Z][a-z]+\s+[A-Z][a-z]+.*[,，]", line)), None)
        if split is not None and split > 0:
            title = " ".join(lines[:split])
            names = []
            for line in lines[split:]:
                if re.match(r"^\d\s|.*(?:University|Institute|DeepMind|Laboratory|大学|学院)", line):
                    break
                names.append(line)
            authors = [re.sub(r"[\d†*]+", "", name).strip(" ,") for name in re.split(r",\s*|\s+and\s+", " ".join(names))]
            authors = [re.sub(r"^and\s+", "", name) for name in authors if name]
        tail = front[marker.end():]
        end = re.search(r"\n\s*(?:Keywords\s*[:：]|Index Terms|关键词|(?:1\s+)?Introduction\b|1[.\s]+引言)", tail, re.I)
        abstract = re.sub(r"(?<=\w)-\n(?=\w)", "", tail[:end.start()] if end else tail[:4000])
        abstract = re.sub(r"\s+", " ", abstract).strip()
    return {"title": title or filename or "当前论文", "authors": authors, "abstract": abstract,
            "source": "上传论文首页", "title_extracted": bool(title)}
