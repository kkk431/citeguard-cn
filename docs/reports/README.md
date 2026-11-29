# 技术报告（可编辑源 + PDF）

本目录存放随版本发布的《CiteGuard-CN 技术报告》，供评审下载、复现与二次编辑。

| 版本 | 可编辑源（Word） | 定稿 PDF | 页数 | 生成日期 |
| --- | --- | --- | --- | --- |
| v1.7.53 | `CiteGuard-CN_technical_report_v1.7.53_2026-11-27.docx` | `CiteGuard-CN_technical_report_v1.7.53_2026-11-27.pdf` | 15 | 2026-11-27 |

## 说明

- **Word 是可编辑源**，PDF 由 Word 导出，两者内容一致；如需引用页码以 PDF 为准。
- 报告由 `report/build_report.py` 生成 DOCX（该脚本与 `report/`、`dist/` 目录在 `.gitignore` 中，不入库，避免每次构建污染提交历史）；本目录只保留发布快照。
- 报告正文 ≤ 15 页，符合竞赛对技术报告篇幅的要求；资源清单作为报告附录 A，同时在 `dist/` 中单独发布。
- 报告中的全部数字均来自 `data/experiments/` 下的实验 JSON，可通过 `python scripts/reproduce_all.py` 复算；口径与样本量见报告第 1 章与附录。

## 许可

报告文本采用 CC BY 4.0；其中引用的第三方图表、数据集与截图版权归各自权利人所有，详见仓库根目录 `THIRD_PARTY_NOTICES.md`。