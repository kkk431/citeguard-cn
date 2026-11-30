/* Report rendering: stats, filters, search, sort, cards/table, evidence. */
(function () {
  const root = document.getElementById("report-root");
  if (!root) return;

  const jobId = root.dataset.jobId;
  const dataEl = document.getElementById("report-data");
  let report = null;
  try {
    report = JSON.parse((dataEl && dataEl.textContent) || "null");
  } catch (e) {
    report = null;
  }

  const STATUS = {
    Exact: { label: "真实一致", cls: "ok", color: "var(--ok)" },
    Minor: { label: "元数据偏差", cls: "warn", color: "var(--warn)" },
    Major: { label: "疑似虚构或错配", cls: "bad", color: "var(--bad)" },
    Unverified: { label: "未找到匹配", cls: "warn", color: "var(--warn)" },
    Unknown: { label: "无法核验", cls: "unknown", color: "var(--unknown)" },
  };
  const RISK = { Major: 3, Unverified: 2, Minor: 2, Unknown: 1, Exact: 0 };
  const SUPPORT = {
    support: { label: "支持", cls: "ok" },
    partial: { label: "部分支持", cls: "warn" },
    contradict: { label: "矛盾", cls: "bad" },
    no_evidence: { label: "无证据", cls: "unknown" },
    not_checked: { label: "未检测", cls: "unknown" },
  };
  const SUPPORT_ORDER = ["support", "partial", "contradict", "no_evidence", "not_checked"];
  const TRIAGE = {
    todo: { label: "待修", cls: "warn" },
    fixed: { label: "已修", cls: "ok" },
    ignored: { label: "忽略", cls: "unknown" },
  };
  const SEVERITY = {
    high: { label: "严重", hint: "Major / 支持度矛盾" },
    medium: { label: "中等", hint: "Minor / 未找到 / 部分支持" },
    low: { label: "轻微", hint: "真实一致 / 无法核验" },
  };
  const state = { filter: "all", q: "", sort: "index", view: "cards", needs: false, fmt: false, sup: "", triage: "", severity: "", page: 1 };
  const PAGE_SIZE = 4;
  let pageZoom = 1;
  var summaryTab = "verdict";

  if (!report) {
    pollJob();
    return;
  }
  render(report);
  loadTriage();
  bindChain();
  loadChain();
  bindReportKeys();
  bindReaderNav();
  bindPageViewerZoom();

  function updateTriageCounts() {
    const el = document.getElementById("triage-counts");
    if (!el) return;
    const counts = { todo: 0, fixed: 0, ignored: 0 };
    Object.keys(window.__triage || {}).forEach(function (key) {
      const st = (window.__triage[key] || {}).state;
      if (counts[st] != null) counts[st] += 1;
    });
    const total = counts.todo + counts.fixed + counts.ignored;
    const all = ((window.__reportData || {}).references || []).length;
    el.textContent = total
      ? "已处理 " + total + (all ? "/" + all : "") + " · 待修 " + counts.todo + " · 已修 " + counts.fixed + " · 忽略 " + counts.ignored
      : "";
  }

  async function loadTriage() {
    try {
      const res = await fetch("/api/report/" + encodeURIComponent(jobId) + "/triage");
      if (!res.ok) return;
      const data = await res.json();
      window.__triage = data.items || {};
      updateTriageCounts();
      apply(window.__reportData || report || {});
    } catch (e) {
      /* triage is optional; keep the report usable without it */
    }
  }

  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function short(value, n) {
    const s = String(value == null ? "" : value);
    return s.length > n ? s.slice(0, n) + "…" : s;
  }

  function pollJob() {
    const stageEl = document.getElementById("loading-stage");
    const progEl = document.getElementById("loading-progress");
    const barEl = document.getElementById("loading-bar");
    const timer = setInterval(async function () {
      try {
        const job = await window.CiteGuard.getJSON("/api/jobs/" + jobId);
        if (stageEl) stageEl.textContent = job.stage || "分析中…";
        if (progEl) progEl.textContent = (job.progress || 0) + "%";
        if (barEl) barEl.style.width = (job.progress || 0) + "%";
        if (job.status === "done") {
          clearInterval(timer);
          window.location.reload();
        } else if (job.status === "error") {
          clearInterval(timer);
          if (stageEl) stageEl.textContent = "分析失败：" + (job.error || "未知错误");
        }
      } catch (err) {
        /* keep polling; a transient 404 is normal while the report is written */
      }
    }, 1400);
  }

  function renderInputMeta(data) {
    const el = document.getElementById("input-meta");
    if (!el) return;
    const meta = data.input_meta;
    if (!meta || !meta.method) {
      el.classList.add("hidden");
      return;
    }
    const methodLabels = {
      ocr: "OCR 识别（扫描件）",
      "pdf-text": "PDF 文字层",
      docx: "Word 正文",
      text: "文本",
    };
    const bits = [methodLabels[meta.method] || meta.method];
    if (meta.pages) bits.push(meta.pages + " 页");
    if (meta.chars) bits.push(meta.chars.toLocaleString() + " 字符");
    const warnings = (meta.warnings || []).filter(Boolean);
    const hasOcrWarning = warnings.some(function (w) { return String(w).indexOf("OCR") >= 0; });
    el.classList.remove("hidden");
    el.innerHTML =
      '<div class="mono-sm">文字来源：<b>' + esc(bits.join(" · ")) + "</b></div>" +
      (meta.ocr && !hasOcrWarning
        ? '<div class="mono-sm" style="margin-top:6px;color:var(--warn)">扫描件经 OCR 抽取：识别错字会传递到引文解析与核验结果，请对照原文复核后再采用本报告结论。</div>'
        : "") +
      (warnings.length
        ? '<ul class="mono-sm" style="margin:8px 0 0 18px;color:var(--muted)">' +
          warnings.map(function (w) { return "<li>" + esc(w) + "</li>"; }).join("") +
          "</ul>"
        : "");
  }

  function selectSummaryTab(name) {
    summaryTab = name;
    const overview = document.getElementById("pane-overview");
    const refs = document.getElementById("refs-pane");
    document.querySelectorAll("[data-summary-tab]").forEach(function (btn) {
      const on = btn.getAttribute("data-summary-tab") === name;
      btn.classList.toggle("on", on);
      btn.setAttribute("aria-selected", on ? "true" : "false");
    });
    if (overview) overview.classList.toggle("hidden", name !== "verdict");
    if (refs) refs.classList.toggle("hidden", name !== "refs");
  }

  function renderVerdict(data) {
    const box = document.getElementById("verdict");
    if (!box) return;
    const refs = data.references || [];
    const byStatus = function (status) {
      return refs.filter(function (r) {
        return ((r.verify && r.verify.status) || "Unknown") === status;
      }).map(function (r) { return r.index; });
    };
    const major = byStatus("Major");
    const minor = byStatus("Minor");
    const unverified = byStatus("Unverified");
    const unknown = byStatus("Unknown");
    const fmtErrors = refs.filter(hasFormatError).map(function (r) { return r.index; });
    const supportRefs = refs.filter(function (r) {
      const label = (r.support && r.support.label) || "";
      return label === "contradict" || label === "partial";
    });
    const contradictRefs = supportRefs.filter(function (r) {
      return (r.support && r.support.label) === "contradict";
    });
    const items = [];
    const idx = function (list) {
      const head = list.slice(0, 5).map(function (i) { return "#" + i; }).join("、");
      return list.length > 5 ? head + " 等" : head;
    };
    if (contradictRefs.length) {
      items.push(
        "<b>" + contradictRefs.length + "</b> 条引用与被引原文矛盾（" +
        idx(contradictRefs.map(function (r) { return r.index; })) + "）——正文论点可能站不住，优先核对"
      );
    }
    if (major.length) {
      items.push("<b>" + major.length + "</b> 条疑似虚构/错配（" + idx(major) + "）——优先核对这几条");
    }
    const partialRefs = supportRefs.filter(function (r) {
      return (r.support && r.support.label) === "partial";
    });
    if (partialRefs.length) {
      items.push(
        "<b>" + partialRefs.length + "</b> 条引用仅被原文部分支持（" +
        idx(partialRefs.map(function (r) { return r.index; })) + "）——建议核对表述是否夸大"
      );
    }
    if (minor.length) {
      items.push("<b>" + minor.length + "</b> 条元数据与数据库不一致（年份/卷期/页/作者）");
    }
    if (unverified.length) {
      items.push("<b>" + unverified.length + "</b> 条在公开数据库未找到匹配（不等于造假；可导入本地题录库或人工核对）");
    }
    if (unknown.length) {
      items.push("<b>" + unknown.length + "</b> 条本次无法核验（数据源不可用）");
    }
    const retracted = refs
      .filter(function (r) { return r.verify && r.verify.retracted; })
      .map(function (r) { return r.index; });
    if (retracted.length) {
      items.push(
        "<b>" + retracted.length + "</b> 条文献在 OpenAlex 有撤稿标记（" +
        idx(retracted) + "）——引用前必须核对原文与撤稿声明"
      );
    }
    if (fmtErrors.length) {
      items.push("<b>" + fmtErrors.length + "</b> 条存在格式错误（点上方「格式错误」筛选查看）");
    }
    const cc = data.citation_consistency || {};
    if (cc.numeric_style) {
      const uncited = cc.uncited_numbers || [];
      const missingNums = cc.missing_numbers || [];
      if (uncited.length) {
        items.push(
          "<b>" + uncited.length + "</b> 条参考文献未被正文引用（" +
          idx(uncited) + "）——按顺序编码制应删除或补引"
        );
      }
      if (missingNums.length) {
        items.push(
          "<b>" + missingNums.length + "</b> 个正文引注编号在文献表中不存在（" +
          missingNums.slice(0, 5).map(function (n) { return "[" + n + "]"; }).join("、") + "）"
        );
      }
      if (cc.order_inversions) {
        items.push("正文首次引用顺序与编号有 <b>" + cc.order_inversions + "</b> 处不一致");
      }
    }
    if (!items.length) {
      items.push("未发现疑似虚构、元数据偏差或格式错误；建议仍人工抽查 1–2 条。");
    }
    box.classList.remove("hidden");
    box.innerHTML =
      '<div class="verdict-head mono-sm">体检结论</div><ul class="verdict-list">' +
      items.map(function (text) { return "<li>" + text + "</li>"; }).join("") +
      "</ul>";
  }

  function renderCitationConsistency(data) {
    var el = document.getElementById("citation-consistency");
    if (!el) return;
    var cc = data.citation_consistency || {};
    if (!cc.numeric_style) {
      if (!cc.note) {
        el.classList.add("hidden");
        return;
      }
      el.classList.remove("hidden");
      el.innerHTML =
        '<div class="mono-sm" style="margin-bottom:6px">正文引注一致性</div>' +
        '<div class="mono-sm" style="color:var(--muted)">' + esc(cc.note) + "</div>";
      return;
    }
    var items = [];
    var uncited = cc.uncited_numbers || [];
    var missing = cc.missing_numbers || [];
    if (uncited.length) {
      items.push(
        "<li>参考文献表中未被正文引用：" +
          uncited.slice(0, 20).map(function (n) { return "[" + n + "]"; }).join("、") +
          (uncited.length > 20 ? " 等 " + uncited.length + " 条" : "") +
          "</li>"
      );
    }
    if (missing.length) {
      items.push(
        "<li>正文引注编号在文献表中不存在：" +
          missing.map(function (n) { return "[" + n + "]"; }).join("、") +
          "</li>"
      );
    }
    if (cc.order_inversions) {
      items.push(
        "<li>首次引用顺序与编号不一致：" + cc.order_inversions +
          " 处（顺序编码制应按正文首次引用顺序编号）</li>"
      );
    }
    if (!items.length) {
      items.push('<li class="ok">正文及附录引注与文献条目对应一致</li>');
    }
    el.classList.remove("hidden");
    el.innerHTML =
      '<div class="mono-sm" style="margin-bottom:8px">正文引注一致性</div>' +
      '<div class="cc-stats">' +
      '<span><b>' + (cc.citations || 0) + '</b><em>正文引注</em></span>' +
      '<span><b>' + (cc.distinct_numbers || 0) + '</b><em>覆盖编号</em></span>' +
      '<span><b>' + (cc.missing_numbers || []).length + '</b><em>缺号</em></span>' +
      '<span><b>' + (cc.uncited_numbers || []).length + '</b><em>未被引用</em></span>' +
      '</div><ul class="verdict-list" style="margin:0;padding-left:18px;font-size:14px;line-height:1.8">' +
      items.join("") + "</ul>" + (cc.note?'<p class="mono-sm">'+esc(cc.note)+'</p>':"");
  }

  function renderReviewSummary(data) {
    const el = document.getElementById("review-summary");
    if (!el) return;
    const r = data.review_summary;
    if (!r || !r.decision) return;
    const color = r.level === "blocker" ? "var(--bad)" : r.level === "minor" ? "var(--warn)" : "var(--ok)";
    const issues = (r.issues || []).slice(0, 8).map(function (x) {
      return "<li>" +
        (x.index == null ? "" : "<b>[" + x.index + "]</b> ") +
        "<b>" + esc(x.kind || "") + "</b>：" + esc(x.text || "") + "</li>";
    }).join("");
    el.dataset.ready = "1";
    // 评审摘要已经是结论，收起旧版「体检结论」要点，避免同一问题说两遍。
    const verdict = document.getElementById("verdict");
    if (verdict) verdict.classList.add("hidden");
    el.innerHTML =
      '<div class="mono-sm">体检结论 · 自动汇总（仅供参考）</div>' +
      '<div style="font-size:15px;font-weight:600;margin:6px 0 4px;color:' + color + '">' +
      esc(r.decision) + "</div>" +
      '<div class="mono-sm" style="color:var(--muted);margin-bottom:6px">' +
      "阻断级问题 " + (r.blockers || 0) + " 项 · 提示级问题 " + (r.minor_issues || 0) +
      " 项 · 已判定支持度 " + (r.support_judged || 0) + " 条" +
      (r.retracted ? " · 撤稿标记 " + r.retracted + " 条" : "") + "</div>" +
      (issues
        ? '<details class="review-issues"><summary>查看 ' + (r.issues || []).length +
          ' 条待修明细</summary><ul class="verdict-list">' + issues + "</ul></details>"
        : "") +
      '<div class="mono-sm" style="color:var(--muted);margin-top:6px">' + esc(r.note || "") + "</div>";
  }

  function renderRetractions(data) {
    const el = document.getElementById("retraction-banner");
    if (!el) return;
    const r = data.retractions;
    if (!r || !r.checked || (!r.retracted && !r.corrected)) {
      el.classList.add("hidden");
      return;
    }
    el.classList.remove("hidden");
    el.classList.add("retraction-panel");
    const parts = [];
    if (r.retracted) parts.push("<b>" + r.retracted + "</b> 条已撤稿");
    if (r.corrected) parts.push("<b>" + r.corrected + "</b> 条有勘误/更新");
    let html = "撤稿与勘误检查：" + parts.join("、") + "（OpenAlex + Crossref）";
    if (r.error) html += "；另有 " + r.error + " 条未完成检查";
    html += "。引用前请打开原文核对撤稿声明或勘误页。";
    el.innerHTML = html;
  }

  function renderHealth(data) {
    const panel = document.getElementById("health-panel");
    if (!panel) return;
    const h = data.health;
    if (!h || !h.dimensions || !h.dimensions.length) {
      panel.classList.add("hidden");
      return;
    }
    panel.classList.remove("hidden");
    const dims = h.dimensions;
    const conf = document.getElementById("health-confidence");
    const rated = typeof h.overall === "number";
    conf.textContent = (rated ? "综合 " + h.overall + " 分 · 等级 " + h.grade : "证据不足，暂不评级") +
      " · 题录核验 " + Math.round((h.verification_coverage || 0)*100) + "% · 证据结论覆盖 " + Math.round((h.support_coverage || 0)*100) + "%";
    const styleBox=document.getElementById("citation-style");
    if(styleBox && data.citation_style){
      styleBox.textContent="识别格式："+data.citation_style.label+"。"+data.citation_style.note;
      if(data.reassessment)styleBox.textContent+=" 本次已重新解析，旧报告已备份；仅复用可靠题录，尚未重新联网或调用模型。";
      const label=document.getElementById("compliance-label");
      if(label)label.textContent=data.citation_style.style==="gbt"?"GB/T 格式检查均分":"题录结构检查（"+(data.stats.compliance_checked||0)+"/"+data.stats.total+" 条）";
    }

    // Score ring.
    const pct = Math.max(0, Math.min(100, Number(h.overall) || 0));
    const circ = 2 * Math.PI * 52;
    document.getElementById("health-score").innerHTML =
      '<svg viewBox="0 0 140 140" width="140" height="140" role="img" aria-label="综合健康分 ' + h.overall + '">' +
      '<circle cx="70" cy="70" r="52" fill="none" stroke="var(--line)" stroke-width="10"/>' +
      '<circle cx="70" cy="70" r="52" fill="none" stroke="#2ee6b0" stroke-width="10" stroke-linecap="round" ' +
      'stroke-dasharray="' + circ.toFixed(1) + '" stroke-dashoffset="' + (circ * (1 - pct / 100)).toFixed(1) + '" ' +
      'transform="rotate(-90 70 70)"/>' +
      '<text x="70" y="66" text-anchor="middle" fill="var(--ink)" font-size="30" font-weight="700">' + h.overall + "</text>" +
      '<text x="70" y="88" text-anchor="middle" fill="var(--muted)" font-size="12">健康分 / 100</text>' +
      '<text x="70" y="108" text-anchor="middle" fill="#ffb84d" font-size="13" font-weight="700">' + esc(h.grade) + " 级</text>" +
      "</svg>";
    if(!rated)document.getElementById("health-score").innerHTML='<div style="padding:25px 10px;text-align:center"><b style="font-size:24px">暂不评级</b><p class="mono-sm">先完成核验与证据检查</p></div>';

    // Radar: five axes in fixed order; unavailable dimensions are drawn at the
    // centre and marked "未检测" (they are excluded from the weighted total).
    const cx = 180;
    const cy = 156;
    const R = 104;
    const angle = function (i) { return -Math.PI / 2 + (i * 2 * Math.PI) / dims.length; };
    const ring = function (k) {
      const pts = dims.map(function (_d, i) {
        return (cx + R * k * Math.cos(angle(i))).toFixed(1) + "," + (cy + R * k * Math.sin(angle(i))).toFixed(1);
      });
      return '<polygon points="' + pts.join(" ") + '" fill="none" stroke="var(--line)" stroke-width="1"/>';
    };
    const axes = dims.map(function (_d, i) {
      return '<line x1="' + cx + '" y1="' + cy + '" x2="' + (cx + R * Math.cos(angle(i))).toFixed(1) +
        '" y2="' + (cy + R * Math.sin(angle(i))).toFixed(1) + '" stroke="var(--line)"/>';
    }).join("");
    const poly = dims.map(function (d, i) {
      const rr = d.available ? R * (Math.max(0, Math.min(100, d.score)) / 100) : 0;
      return (cx + rr * Math.cos(angle(i))).toFixed(1) + "," + (cy + rr * Math.sin(angle(i))).toFixed(1);
    }).join(" ");
    const dots = dims.map(function (d, i) {
      const rr = d.available ? R * (Math.max(0, Math.min(100, d.score)) / 100) : 0;
      if(!d.available)return "";
      const x = cx + rr * Math.cos(angle(i));
      const y = cy + rr * Math.sin(angle(i));
      return '<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="3.5" fill="' +
        (d.available ? "var(--accent)" : "var(--muted)") + '"/>';
    }).join("");
    const labels = dims.map(function (d, i) {
      const lx = cx + (R + 20) * Math.cos(angle(i));
      const ly = cy + (R + 30) * Math.sin(angle(i));
      const anchor = Math.abs(Math.cos(angle(i))) < 0.2 ? "middle" : (Math.cos(angle(i)) > 0 ? "start" : "end");
      const value = d.available ? d.score : "未检测";
      return '<text x="' + lx.toFixed(1) + '" y="' + ly.toFixed(1) + '" text-anchor="' + anchor +
        '" fill="var(--ink)" font-size="12">' + esc(d.key==="compliance" && d.label==="题录结构完整性"?"结构完整性":d.label) + "</text>" +
        '<text x="' + lx.toFixed(1) + '" y="' + (ly + 17).toFixed(1) + '" text-anchor="' + anchor +
        '" fill="' + (d.available ? "var(--accent)" : "var(--muted)") + '" font-size="12" font-weight="700">' + value + "</text>";
    }).join("");
    document.getElementById("health-radar").innerHTML =
      '<svg viewBox="0 0 360 320" width="360" height="320" role="img" aria-label="五维引用健康雷达图">' +
      ring(0.25) + ring(0.5) + ring(0.75) + ring(1) + axes +
      (dims.every(function(d){return d.available;})?'<polygon points="' + poly + '" fill="rgba(46,230,176,.16)" stroke="#2ee6b0" stroke-width="2"/>':"") +
      dots + labels + "</svg>";

    // Dimension rows: score + weight + why.
    const rows = dims.map(function (d) {
      const width = d.available ? Math.max(0, Math.min(100, d.score)) : 0;
      const detail = healthDetail(d);
      return '<div class="health-dim' + (d.available ? "" : " off") + '">' +
        '<div class="hd-head"><span>' + esc(d.label) + "</span><b>" +
        (d.available ? d.score + " 分" : "未检测") + "</b></div>" +
        '<div class="hd-bar"><i style="width:' + width + '%"></i></div>' +
        '<div class="hd-meta">权重 ' + d.weight + "%" + (detail ? " · " + esc(detail) : "") + "</div>" +
        (d.note?'<div class="hd-meta">'+esc(d.note)+'</div>':"") +
        "</div>";
    }).join("");
    document.getElementById("health-dims").innerHTML = rows;

    const fixes = (h.top_fixes || []).map(function (f) {
      const sev = f.severity === "high" ? "高" : f.severity === "medium" ? "中" : "低";
      return '<li class="sev-' + esc(f.severity) + '"><span class="fix-sev">' + sev + "</span>" +
        "<b>" + esc(f.title) + "</b><span>" + esc(f.detail || "") + "</span></li>";
    }).join("");
    document.getElementById("health-fixes").innerHTML =
      '<div class="mono-sm">最该先修</div><ol class="health-fix-list">' + fixes + "</ol>";

    let note = ((h.rating_reasons || []).join("；") + "。" + (h.disclaimer || ""));
    if ((h.confidence || 0) < 1) {
      const missing = dims.filter(function (d) { return !d.available; }).map(function (d) { return d.label; });
      note += " 本次未检测：" + missing.join("、") + "（已从总分中排除）。";
    }
    document.getElementById("health-note").textContent = note;
  }

  function healthDetail(d) {
    const x = d.detail || {};
    if (d.key === "authenticity") {
      return "精确 " + (x.Exact || 0) + " · 偏差 " + (x.Minor || 0) + " · 未找到 " + (x.Unverified || 0) +
        " · 错配 " + (x.Major || 0);
    }
    if (d.key === "support") {
      return "支持 " + (x.support || 0) + " · 部分 " + (x.partial || 0) + " · 矛盾 " + (x.contradict || 0) +
        " · 证据不足 " + (x.no_evidence || 0);
    }
    if (d.key === "relevance") return "正文引用 " + (x.cited_refs || 0) + "/" + (x.total || 0) + " 条";
    if (d.key === "coverage") return "编号 " + (x.numbers || 0) + " 个 · 缺失 " + ((x.missing || []).length) + " 个";
    if (d.key === "compliance") return (x.style && x.style!=="gbt"?"结构检查均分 ":"国标均分 ") + (x.avg == null ? "-" : x.avg) + "/100";
    return "";
  }

  function renderFigureChecks(data) {
    const el = document.getElementById("figure-checks");
    if (!el) return;
    const blocks = data.figure_checks || [];
    if (!blocks.length) return;
    const rows = blocks.map(function (b) {
      const items = (b.items || []).map(function (it) {
        const verdict = it.verdict || (it.ok ? "supported" : "error");
        const cls = verdict === "supported" ? "ok" : verdict === "contradicted" ? "bad" : "warn";
        return '<li><span class="chip ' + cls + '">' + esc(verdict) + "</span> " +
          esc(it.claim || "") +
          (it.reason ? '<span class="mono-sm" style="color:var(--muted)"> · ' + esc(it.reason) + "</span>" : "") +
          (it.error ? '<span class="mono-sm" style="color:var(--muted)"> · ' + esc(it.error) + "</span>" : "") +
          (it.advice ? '<div class="fig-advice">改法：' + esc(it.advice.text) + "</div>" : "") +
          "</li>";
      }).join("");
      const kindLabel = b.kind === "table" ? "表" : "图";
      return '<div style="margin-top:8px"><b>' + kindLabel + " " + esc(b.number || "") + "</b> · 第 " +
        esc(b.page == null ? "?" : b.page) + " 页" +
        (b.caption ? ' <span class="mono-sm" style="color:var(--muted)">' + esc(b.caption) + "</span>" : "") +
        (b.error ? '<div class="mono-sm" style="color:var(--warn)">' + esc(b.error) + "</div>" : "") +
        '<ul class="verdict-list" style="margin:4px 0 0;padding-left:18px">' + items + "</ul></div>";
    }).join("");
    el.classList.remove("hidden");
    el.innerHTML =
      '<div class="mono-sm">正文图表结论抽检（可选 · 视觉模型）</div>' +
      '<div class="mono-sm" style="color:var(--muted);margin:4px 0 2px">' +
      "每条结论对照自动定位的图页判断“支持 / 不支持 / 信息不足”；不替代人工读图，也不判断数据是否造假。</div>" +
      rows;
  }

  function renderSourceHealth(data) {
    const el = document.getElementById("source-health");
    if (!el) return;
    const health = (data.run_config && data.run_config.source_health) || {};
    const degraded = health.degraded || {};
    const names = { openalex: "OpenAlex", crossref: "Crossref", arxiv: "arXiv", semantic_scholar: "Semantic Scholar" };
    const parts = Object.keys(degraded)
      .filter(function (k) { return degraded[k] > 0; })
      .map(function (k) { return (names[k] || k) + " 冷却 " + degraded[k] + " 秒"; });
    const errors = health.errors || 0;
    if (!parts.length && errors <= 0) return;
    const unknown = (data.stats && data.stats.Unknown) || 0;
    el.className = "panel warn-panel";
    el.innerHTML =
      '<div class="mono-sm">数据源状态</div>' +
      '<div style="margin-top:4px;font-size:13px;line-height:1.7">' +
      "本次核验期间" + (parts.length ? " " + parts.join("、") : "数据源出现失败") +
      (errors > 0 ? "，" + errors + " 次请求失败" : "") +
      "；因此有 <b>" + unknown + "</b> 条结果标为「无法核验」。" +
      "这不是论文本身的问题——来源限流时我们如实标 Unknown，可稍后重试或手动核对。</div>";
  }

  function chartColor(key) {
    const light = document.body.classList.contains("theme-light");
    const map = light ? {
      Exact: "#08785f", Minor: "#b26a00", Unverified: "#5f726d", Unknown: "#0b7285", Major: "#c0392b",
      support: "#08785f", partial: "#b26a00", contradict: "#c0392b", no_evidence: "#5f726d", not_checked: "#8798a1"
    } : {
      Exact: "#3ce6b4", Minor: "#ffb84d", Unverified: "#9fb5ae", Unknown: "#55d6ff", Major: "#ff6b57",
      support: "#3ce6b4", partial: "#ffb84d", contradict: "#ff6b57", no_evidence: "#9fb5ae", not_checked: "#5b6b70"
    };
    return map[key] || (light ? "#0b7285" : "#55d6ff");
  }

  function chartOption(c) {
    return function (t) {
      const rows = c.rows || [];
      const opt = CGCharts.base();
      opt.grid = { left: 6, right: 36, top: 6, bottom: 2, containLabel: true };
      opt.xAxis = CGCharts.valueAxis();
      opt.yAxis = CGCharts.axis();
      opt.yAxis.inverse = true;
      opt.yAxis.data = rows.map(function (r) { return r.label; });
      opt.tooltip.trigger = "axis";
      opt.tooltip.axisPointer = { type: "shadow" };
      opt.tooltip.formatter = function (params) {
        const p = params[0] || {};
        const d = p.data || {};
        return esc(d.label) + "<br/>" + d.value + " 条 · " + Number(d.pct || 0).toFixed(1) + "%";
      };
      opt.series = [{
        type: "bar",
        barWidth: 14,
        data: rows.map(function (r) {
          return { value: r.value, pct: r.pct, label: r.label, itemStyle: { color: chartColor(r.key), borderRadius: [0, 4, 4, 0] } };
        }),
        label: { show: true, position: "right", color: t.muted, fontSize: 11, formatter: "{c}" }
      }];
      return opt;
    };
  }

  function renderCharts(data) {
    const el = document.getElementById("report-charts");
    if (!el) return;
    const charts = data.charts || [];
    el.innerHTML = charts.map(function (c) {
      const rows = (c.rows || []).map(function (r) {
        const pct = Math.max(0, Math.min(100, Number(r.pct) || 0));
        return '<div class="chart-row">' +
          '<span class="chart-label">' + esc(r.label) + '</span>' +
          '<span class="chart-bar bar-' + esc(r.key) + '"><i style="width:' + pct.toFixed(1) + '%"></i></span>' +
          '<span class="chart-val"><b>' + r.value + '</b><em>' + pct.toFixed(1) + '%</em></span>' +
          '</div>';
      }).join("");
      const table = '<table class="table mini"><thead><tr><th>类别</th><th>数量</th><th>占比</th></tr></thead><tbody>' +
        (c.rows || []).map(function (r) {
          return '<tr><td>' + esc(r.label) + '</td><td>' + r.value + '</td><td>' + r.pct + '%</td></tr>';
        }).join("") + '</tbody></table>';
      return '<div class="panel compact chart-card" data-chart-id="' + esc(c.id) + '">' +
        '<div class="mono-sm">' + esc(c.title) + '</div>' +
        '<div class="chart-sub">' + esc(c.subtitle || "") + '</div>' +
        '<div class="chart-echart" id="rchart-' + esc(c.id) + '"></div>' +
        '<div class="chart-rows">' + rows + '</div>' +
        '<details class="chart-table"><summary>表格视图</summary>' + table + '</details>' +
        '<div class="chart-note">' + esc(c.note || "") + '</div></div>';
    }).join("");
    // Progressive enhancement: draw ECharts when the library is available.
    window.__reportCharts = charts;
    enhanceReportCharts(0);
  }

  function enhanceReportCharts(attempt) {
    const charts = window.__reportCharts || [];
    if (!window.echarts || !window.CGCharts) {
      if (attempt < 20) setTimeout(function () { enhanceReportCharts(attempt + 1); }, 100);
      return;
    }
    charts.forEach(function (c) {
      const box = document.getElementById("rchart-" + c.id);
      const card = box ? box.closest(".chart-card") : null;
      if (!box || !card || !(c.rows || []).length) return;
      card.classList.add("has-echart");
      if (!box.dataset.chartReady) {
        CGCharts.mount(box, chartOption(c));
      }
    });
  }

  function jumpToRef(n) {
    const data = window.__reportData || {};
    selectSummaryTab("refs");
    let items = visibleItems(data);
    let idx = items.findIndex(function (r) { return Number(r.index) === Number(n); });
    if (idx < 0) {
      resetReaderFilters(data);
      items = visibleItems(data);
      idx = items.findIndex(function (r) { return Number(r.index) === Number(n); });
    }
    if (idx < 0) {
      if (window.CiteGuard) window.CiteGuard.toast("没有找到第 " + n + " 条参考文献");
      return;
    }
    jumpToItemPos(idx);
  }

  function resetReaderFilters(data) {
    state.filter = "all";
    state.q = "";
    state.needs = false;
    state.fmt = false;
    state.sup = "";
    state.triage = "";
    state.severity = "";
    const search = document.getElementById("search");
    if (search) search.value = "";
    const triage = document.getElementById("triage-filter");
    if (triage) triage.value = "";
    const severity = document.getElementById("severity-filter");
    if (severity) severity.value = "";
    render(data);
  }

  function jumpToItemPos(pos) {
    const data = window.__reportData || {};
    const items = visibleItems(data);
    if (pos < 0 || pos >= items.length) return;
    selectSummaryTab("refs");
    if (document.getElementById("ref-drawer") && !document.getElementById("ref-drawer").hidden) closeRefDrawer();
    state.view = "cards";
    const viewSel = document.getElementById("view");
    if (viewSel) viewSel.value = "cards";
    state.page = Math.floor(pos / PAGE_SIZE) + 1;
    apply(data);
    window.setTimeout(function () {
      const card = document.querySelector('#ref-list .ref[data-pos="' + pos + '"]');
      if (card) {
        card.scrollIntoView({ block: "center" });
        card.focus();
        card.classList.add("kb-active");
      }
      openRefDrawer(pos);
    }, 60);
  }

  function jumpToPage(value) {
    const data = window.__reportData || {};
    const items = visibleItems(data);
    const pages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
    const page = Number(value);
    if (!Number.isFinite(page) || page < 1) return false;
    if (document.getElementById("ref-drawer") && !document.getElementById("ref-drawer").hidden) closeRefDrawer();
    state.view = "cards";
    const viewSel = document.getElementById("view");
    if (viewSel) viewSel.value = "cards";
    state.page = Math.min(pages, Math.round(page));
    apply(data);
    const scroll = document.querySelector(".ref-workbench");
    if (scroll) scroll.scrollTop = 0;
    return true;
  }

  function moveReaderSelection(delta) {
    const data = window.__reportData || {};
    const items = visibleItems(data);
    if (!items.length) return;
    const active = document.querySelector("#ref-list .ref.kb-active");
    const focused = document.activeElement && document.activeElement.closest
      ? document.activeElement.closest("#ref-list .ref")
      : null;
    const current = focused || active;
    let pos = current ? Number(current.dataset.pos) : -1;
    if (Number.isNaN(pos)) pos = -1;
    const next = pos < 0
      ? (delta > 0 ? 0 : items.length - 1)
      : Math.min(items.length - 1, Math.max(0, pos + delta));
    const reopen = document.getElementById("ref-drawer") && !document.getElementById("ref-drawer").hidden;
    if (reopen) closeRefDrawer();
    state.view = "cards";
    const viewSel = document.getElementById("view");
    if (viewSel) viewSel.value = "cards";
    state.page = Math.floor(next / PAGE_SIZE) + 1;
    apply(data);
    const card = document.querySelector('#ref-list .ref[data-pos="' + next + '"]');
    if (card) {
      document.querySelectorAll("#ref-list .ref.kb-active").forEach(function (el) { el.classList.remove("kb-active"); });
      card.classList.add("kb-active");
      card.focus();
      card.scrollIntoView({ block: "nearest" });
    }
    if (reopen) openRefDrawer(next);
  }

  function renderCitationCoverage(data) {
    const el = document.getElementById("citation-coverage");
    if (!el) return;
    const cv = (data.citations || {}).coverage;
    if (!cv || !cv.refs) { el.classList.add("hidden"); return; }
    el.classList.remove("hidden");
    const un = cv.uncited || [];
    let note = "";
    if (un.length) {
      const shown = un.slice(0, 8).join("、");
      note = '<div class="inline-note">未被正文引用：第 ' + esc(shown) + (un.length > 8 ? " 等 " + un.length + " 条" : " 条") + "</div>";
    } else {
      note = '<div class="inline-note">每一条参考文献都在正文里出现过。</div>';
    }
    el.innerHTML = "<h3>正文引注覆盖</h3>" +
      '<div class="cov-num"><b>' + cv.cited + "</b><span>/ " + cv.refs + " 条被正文引用</span></div>" + note;
  }

  function chainStatus(status) {
    const map = {
      indirect: ["间接撤稿", "bad"],
      clean: ["未发现", "ok"],
      no_references: ["无参考文献表", "unknown"],
      error: ["未完成", "warn"],
    };
    return map[status] || [status || "未知", "unknown"];
  }

  function renderChain(d) {
    const panel = document.getElementById("chain-panel");
    const list = document.getElementById("chain-list");
    const meta = document.getElementById("chain-meta");
    if (!panel || !list) return;
    if (!hasChainCandidates()) { panel.classList.add("hidden"); return; }
    panel.classList.remove("hidden");
    if (!d || !d.available) {
      if (meta) meta.textContent = (d && d.reason) || "尚未检查";
      return;
    }
    const s = d.summary || {};
    if (meta) {
      meta.textContent = "已检查 " + (s.checked || 0) + " 条引用 · 抽样 " +
        (s.references_sampled || 0) + " 条 · 间接撤稿 " + (s.indirect || 0) + " 条";
    }
    const head = '<div class="chain-summary">' +
      '<span><b>' + (s.indirect || 0) + "</b>间接撤稿</span>" +
      '<span><b>' + (s.clean || 0) + "</b>未发现</span>" +
      '<span><b>' + (s.no_references || 0) + "</b>无参考文献表</span>" +
      '<span><b>' + (s.error || 0) + "</b>未完成</span>" +
      '<span>平均抽样覆盖 ' + Math.round((s.average_coverage || 0) * 100) + "%</span>" +
      "</div>";
    const rows = (d.items || []).map(function (it) {
      const pair = chainStatus(it.status);
      const jump = it.index != null
        ? ' <button class="cite-jump" type="button" data-chain-jump="' + it.index + '">第 ' + it.index + " 条</button>"
        : "";
      const retracted = (it.retracted || []).map(function (r) {
        return "<li><b>" + esc(r.title || r.id || "") + "</b>" +
          (r.doi ? ' <span class="mono-sm">' + esc(r.doi) + "</span>" : "") + "</li>";
      }).join("");
      return '<div class="chain-item">' +
        '<div class="chain-item-head"><span class="chip ' + pair[1] + '">' + pair[0] + "</span>" +
        "<b>第 " + esc(it.index == null ? "?" : it.index) + " 条</b>" +
        '<span class="chain-sub">' + esc(it.title || it.doi || "") + "</span>" + jump + "</div>" +
        '<p>' + esc(it.detail || "") + "</p>" +
        (retracted ? "<ul>" + retracted + "</ul>" : "") +
        "</div>";
    }).join("");
    list.innerHTML = head + rows;
  }

  function hasChainCandidates() {
    const refs = ((window.__reportData || report || {}).references) || [];
    return refs.some(function (r) {
      const p = r.parsed || {};
      const v = r.verify || {};
      return p.doi && (v.status === "Exact" || v.status === "Minor");
    });
  }

  async function loadChain() {
    if (!hasChainCandidates()) return;
    try {
      const res = await fetch("/api/report/" + encodeURIComponent(jobId) + "/citation-chain");
      if (!res.ok) return;
      const d = await res.json();
      renderChain(d);
    } catch (e) {
      /* optional panel; keep the report usable */
    }
  }

  function bindChain() {
    const btn = document.getElementById("btn-chain");
    const status = document.getElementById("chain-status");
    if (!btn || btn.__chainBound) return;
    btn.__chainBound = true;
    btn.addEventListener("click", async function () {
      btn.disabled = true;
      if (status) status.textContent = "检查中…";
      try {
        const res = await fetch("/api/report/" + encodeURIComponent(jobId) + "/citation-chain", { method: "POST" });
        const d = await res.json();
        renderChain(d);
        if (status) status.textContent = d.available ? "已刷新" : (d.reason || "");
      } catch (e) {
        if (status) status.textContent = "检查失败，稍后重试";
      } finally {
        btn.disabled = false;
      }
    });
    const list = document.getElementById("chain-list");
    if (list && !list.__chainJump) {
      list.__chainJump = true;
      list.addEventListener("click", function (e) {
        const b = e.target && e.target.closest ? e.target.closest("[data-chain-jump]") : null;
        if (b) jumpToRef(b.getAttribute("data-chain-jump"));
      });
    }
  }

  function renderCitations(data) {
    const panel = document.getElementById("citation-panel");
    const list = document.getElementById("citation-list");
    if (!panel || !list) return;
    const c = data.citations || {};
    const items = (c.items || []).slice(0, 6);
    if (!items.length) { panel.classList.add("hidden"); return; }
    panel.classList.remove("hidden");
    const summary = c.summary || {};
    const count = document.getElementById("citation-count");
    if (count) count.textContent = (summary.total || items.length) + " 处 · 覆盖 " + (summary.sentences || 0) + " 句";
    list.innerHTML = items.map(function (it) {
      const nums = (it.ref_numbers || []).slice(0, 4);
      let tail = "";
      if (nums.length) {
        tail = nums.map(function (n) { return '<button class="cite-jump" type="button" data-ref-jump="' + n + '">第 ' + n + ' 条</button>'; }).join("");
      } else if (it.style === "author_year" || it.style === "cn_author_year") {
        tail = "<em>作者-年</em>";
      }
      const page = it.page
        ? '<button class="cite-page-btn" type="button" data-page-view="' + it.page + '">第 ' + it.page + ' 页</button>'
        : "";
      return "<li><code>" + esc(it.key || "") + "</code><span>" + esc((it.sentence || "").slice(0, 100)) + "</span>" + ((page || tail) ? "<span class=\"cite-tail\">" + page + tail + "</span>" : "") + "</li>";
    }).join("");
    const note = document.getElementById("citation-note");
    if (note) {
      const bits = [];
      if (c.truncated) bits.push("只列出前 6 处；报告 JSON 含完整列表。");
      const caps = c.captions || {};
      if (caps.unique) {
        const labels = (caps.items || []).slice(0, 5).map(function (x) { return x.label; }).join("、");
        bits.push("正文还提到 " + caps.total + " 处图表（" + labels + (caps.unique > 5 ? " 等" : "") + "）");
      }
      note.textContent = bits.join(" ");
    }
    if (!list.__jumpBound) {
      list.__jumpBound = true;
      list.addEventListener("click", function (e) {
        const btn = e.target && e.target.closest ? e.target.closest("[data-ref-jump]") : null;
        if (btn) { jumpToRef(btn.getAttribute("data-ref-jump")); return; }
        const pageBtn = e.target && e.target.closest ? e.target.closest("[data-page-view]") : null;
        if (pageBtn) {
          const n = Number(pageBtn.getAttribute("data-page-view"));
          const hit = (items || []).find(function (x) { return x.page === n; });
          openPageViewer(n, (hit && hit.sentence) || "");
        }
      });
    }
  }

  function render(data) {
  window.__reportData = data;
    renderInputMeta(data);
    renderVerdict(data);
    renderSourceHealth(data);
    renderReviewSummary(data);
    renderHealth(data);
    renderRetractions(data);
    selectSummaryTab(summaryTab);
    document.querySelectorAll("[data-summary-tab]").forEach(function (btn) {
      if (btn.__tabBound) return;
      btn.__tabBound = true;
      btn.addEventListener("click", function () {
        selectSummaryTab(btn.getAttribute("data-summary-tab"));
      });
    });
    renderFigureChecks(data);
    renderCitationConsistency(data);
    renderCitations(data);
    renderCitationCoverage(data);
    renderCharts(data);
    const s = data.stats || {};
    const total = s.total || 1;

    const stats = [
      ["参考文献", s.total || 0, ""],
      ["真实一致", s.Exact || 0, "ok"],
      ["元数据偏差", s.Minor || 0, "warn"],
      ["疑似虚构/错配", s.Major || 0, "bad"],
      ["未找到匹配", s.Unverified || 0, "warn"],
      ["无法核验", s.Unknown || 0, ""],
    ];
    document.getElementById("stats").innerHTML = stats
      .map(function (x) {
        return '<div class="stat ' + x[2] + '"><b>' + x[1] + "</b><span>" + x[0] + "</span></div>";
      })
      .join("");
    document.getElementById("compliance").textContent =
      s.avg_compliance == null ? "—" : s.avg_compliance;

    const parts = [
      ["Exact", s.Exact || 0, "var(--ok)"],
      ["Minor", s.Minor || 0, "var(--warn)"],
      ["Major", s.Major || 0, "var(--bad)"],
      ["Unverified", s.Unverified || 0, "#c9a86a"],
      ["Unknown", s.Unknown || 0, "var(--unknown)"],
    ];
    document.getElementById("riskbar").innerHTML = parts
      .map(function (p) {
        return '<i style="width:' + (100 * p[1]) / total + "%;background:" + p[2] + '"></i>';
      })
      .join("");
    document.getElementById("risklegend").innerHTML = parts
      .map(function (p) {
        return "<span><i style='display:inline-block;width:7px;height:7px;border-radius:50%;background:" + p[2] + ";margin-right:5px'></i>" + STATUS[p[0]].label + " " + p[1] + "</span>";
      })
      .join("");

    const supportStats = s.support || null;
    const supportMeta = s.support_meta || {};
    const supportEl = document.getElementById("support-summary");
    if (supportEl) {
      if (supportStats) {
        supportEl.classList.remove("hidden");
        const notes = [];
        if (supportMeta.candidates != null) {
          notes.push("可判定 " + supportMeta.candidates + " 条");
        }
        if (supportMeta.judged != null) {
          notes.push("本次已判定 " + supportMeta.judged + " 条（上限 " + supportMeta.cap + "）");
        }
        if (supportMeta.skipped_by_cap) {
          notes.push("因上限跳过 " + supportMeta.skipped_by_cap + " 条");
        }
        if (supportMeta.skipped_no_abstract) {
          notes.push(
            "命中记录缺摘要 " + supportMeta.skipped_no_abstract +
            " 条（判断引用是否被支持需要摘要；导出题录时勾选摘要再导入即可）"
          );
        }
        if (supportMeta.low_confidence) {
          notes.push("低置信 " + supportMeta.low_confidence + " 条（阈值 " +
            (supportMeta.abstain_threshold != null ? supportMeta.abstain_threshold.toFixed(2) : "0.90") +
            "，建议人工复核）");
        }
        if (supportMeta.skipped_unreliable_match) {
          notes.push(
            "题录匹配度不足 " + supportMeta.skipped_unreliable_match +
            " 条（摘要可能属于别的论文，为避免误判未做支持度判定）"
          );
        }
        if (!supportMeta.judge_available) {
          notes.push("未配置 LLM judge，全部为「未检测」");
        }
        const judged = supportMeta.judged || 0;
        const emptyText = judged ? "" :
          '<div class="support-empty"><b>' + (s.total || 0) + '</b> 条参考文献本轮均未检测</div>' +
          '<div class="support-sub">' +
          (supportMeta.cap != null ? "支持度上限为 " + supportMeta.cap + "，调大上限后重跑即可。" : "") +
          (supportMeta.skipped_no_abstract ? "其中 " + supportMeta.skipped_no_abstract + " 条命中记录缺摘要。" : "") +
          "</div>";
        supportEl.innerHTML =
          '<div class="mono-sm" style="margin-bottom:8px">引用支持度 · LLM judge（仅供参考）</div>' +
          (judged
            ? '<div class="risklegend">' + SUPPORT_ORDER.map(function (k) {
                const label = k === "not_checked" ? "未检测" : (SUPPORT[k] ? SUPPORT[k].label : k);
                return "<span><em>" + label + "</em><b>" + (supportStats[k] || 0) + "</b></span>";
              }).join("") + '</div>' +
              (notes.length ? '<div class="mono-sm" style="margin-top:8px;color:var(--muted)">' + notes.join(" · ") + "</div>" : "")
            : emptyText);
      } else {
        supportEl.classList.add("hidden");
      }
    }

    const libraryEl = document.getElementById("library-summary");
    if (libraryEl) {
      const entries = s.library_entries || 0;
      const hits = s.library_hits || 0;
      if (entries) {
        libraryEl.classList.remove("hidden");
        libraryEl.innerHTML =
          '<div class="mono-sm">本地题录库：<b>' + entries + "</b> 条 · 本次命中 <b>" + hits + "</b> 条" +
          (hits ? "" : "（没有命中：可到「题录库」追加对应年份的导出）") +
          " · <a href=\"/library\">管理题录库</a></div>";
      } else {
        libraryEl.classList.add("hidden");
      }
    }

    const formatErrors = (data.references || []).filter(hasFormatError).length;
    const supportCounts = s.support || null;
    const chips = [["all", "全部", s.total || 0]].concat(
      ["Exact", "Minor", "Major", "Unverified", "Unknown"].map(function (k) {
        return [k, STATUS[k].label, s[k] || 0];
      })
    );
    const chipEl = document.getElementById("chips");
    const supportChips = [];
    if (supportCounts) {
      if (supportCounts.contradict) {
        supportChips.push(
          '<button class="chip chip-sup' + (state.sup === "contradict" ? " on" : "") +
          '" data-sup="contradict" title="只显示与引用句矛盾的条目">支持度矛盾 ' + supportCounts.contradict + "</button>"
        );
      }
      if (supportCounts.partial) {
        supportChips.push(
          '<button class="chip chip-sup' + (state.sup === "partial" ? " on" : "") +
          '" data-sup="partial" title="只显示仅被部分支持的条目">部分支持 ' + supportCounts.partial + "</button>"
        );
      }
    }
    chipEl.innerHTML =
      chips
        .map(function (c) {
          return '<button class="chip' + (state.filter === c[0] && !state.needs && !state.fmt && !state.sup && !state.triage && !state.severity ? " on" : "") + '" data-filter="' + c[0] + '">' + c[1] + " " + c[2] + "</button>";
        })
        .join("") +
      supportChips.join("") +
      '<button class="chip chip-needs' + (state.needs ? " on" : "") + '" data-needs="1" title="只显示疑似虚构/元数据偏差/格式有问题/引用矛盾或部分支持的条目">仅看需处理</button>' +
      '<button class="chip' + (state.fmt ? " on" : "") + '" data-fmt="1" title="只显示存在 error 级格式问题的条目">格式错误 ' + formatErrors + "</button>";
    chipEl.querySelectorAll(".chip").forEach(function (btn) {
      btn.addEventListener("click", function () {
        if (btn.dataset.needs) {
          state.needs = !state.needs;
          state.fmt = false;
          state.sup = "";
        } else if (btn.dataset.fmt) {
          state.fmt = !state.fmt;
          state.needs = false;
          state.sup = "";
        } else if (btn.dataset.sup) {
          state.sup = state.sup === btn.dataset.sup ? "" : btn.dataset.sup;
          state.needs = false;
          state.fmt = false;
          state.filter = "all";
        } else {
          state.filter = btn.dataset.filter;
          state.needs = false;
          state.fmt = false;
          state.sup = "";
        }
        render(data);
        apply(data);
      });
    });

    const search = document.getElementById("search");
    if (search && !search.__bound) {
      search.__bound = true;
      search.addEventListener("input", function () {
        state.q = search.value.trim().toLowerCase();
        apply(data);
      });
    }
    const sortSel = document.getElementById("sort");
    if (sortSel && !sortSel.__bound) {
      sortSel.__bound = true;
      sortSel.addEventListener("change", function (e) {
        state.sort = e.target.value;
        apply(data);
      });
    }
    const viewSel = document.getElementById("view");
    if (viewSel && !viewSel.__bound) {
      viewSel.__bound = true;
      viewSel.addEventListener("change", function (e) {
        state.view = e.target.value;
        apply(data);
      });
    }
    const triageSel = document.getElementById("triage-filter");
    if (triageSel) {
      triageSel.value = state.triage;
      if (!triageSel.__bound) {
        triageSel.__bound = true;
        triageSel.addEventListener("change", function (e) {
          state.triage = e.target.value;
          apply(data);
        });
      }
    }
    const severitySel = document.getElementById("severity-filter");
    if (severitySel) {
      severitySel.value = state.severity;
      if (!severitySel.__bound) {
        severitySel.__bound = true;
        severitySel.addEventListener("change", function (e) {
          state.severity = e.target.value;
          apply(data);
        });
      }
    }

    const copyBtn = document.getElementById("copy-suggestions");
    if (copyBtn) {
      copyBtn.addEventListener("click", function () {
        const text = suggestionText(data);
        window.CiteGuard.copyText(text).then(function (ok) {
          window.CiteGuard.toast(ok ? "修改建议已复制到剪贴板" : "复制失败，请手动选择文本");
        });
      });
    }
    const printBtn = document.getElementById("print-report");
    if (printBtn) printBtn.addEventListener("click", function () { window.print(); });

    const copyRefsBtn = document.getElementById("copy-refs");
    if (copyRefsBtn) {
      copyRefsBtn.addEventListener("click", function () {
        const lines = (data.formatted_reference_list || [])
          .filter(function (x) { return x && x.entry; })
          .map(function (x) { return "[" + (x.index == null ? "" : x.index) + "] " + x.entry; });
        if (!lines.length) {
          window.CiteGuard.toast("本次没有可导出的参考文献表");
          return;
        }
        window.CiteGuard.copyText(lines.join("\n")).then(function (ok) {
          window.CiteGuard.toast(ok ? "参考文献表已复制（按原文重排，请核对）" : "复制失败，请手动选择文本");
        });
      });
    }

    if (!document.__reportClickBound) {
      document.__reportClickBound = true;
      document.addEventListener("click", function (ev) {
      const evBtn = ev.target && ev.target.closest ? ev.target.closest(".ref-evidence") : null;
      if (evBtn) {
        openEvidence(Number(evBtn.dataset.pos || 0));
        return;
      }
      if (ev.target && ev.target.closest && ev.target.closest("[data-close]")) {
        closeEvidence();
        return;
      }
      const btn = ev.target && ev.target.closest ? ev.target.closest(".ref-to-library") : null;
      if (!btn) return;
      const payload = {
        title: btn.getAttribute("data-title") || "",
        authors: btn.getAttribute("data-authors") || "",
        year: btn.getAttribute("data-year") || "",
        venue: btn.getAttribute("data-venue") || "",
        doi: btn.getAttribute("data-doi") || "",
      };
      btn.disabled = true;
      fetch("/api/library/add", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
        .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
        .then(function (res) {
          if (!res.ok) throw new Error((res.d && res.d.detail) || "加入失败");
          btn.textContent = res.d.added ? "已加入题录库" : "题录库中已有";
          window.CiteGuard.toast(res.d.added ? "已加入题录库，后续核验会自动使用" : "题录库中已有同题名记录");
        })
        .catch(function () {
          btn.disabled = false;
          window.CiteGuard.toast("加入失败，请稍后重试");
        });
      });
    }

    apply(data);
  }

  function hasFormatError(item) {
    const issues = (item.compliance && item.compliance.issues) || [];
    return issues.some(function (i) { return i.level === "error"; });
  }

  function needsAttention(item) {
    const status = (item.verify && item.verify.status) || "Unknown";
    const sup = (item.support && item.support.label) || "";
    if (sup === "contradict" || sup === "partial") return true;
    if (status !== "Exact") return true;
    return hasFormatError(item);
  }

  function riskScore(item) {
    const status = (item.verify && item.verify.status) || "Unknown";
    const sup = (item.support && item.support.label) || "";
    let score = RISK[status] || 0;
    // A citation whose source contradicts the sentence is more urgent than a
    // metadata drift: the paper's argument, not just the entry, may be wrong.
    if (sup === "contradict") score += 4;
    else if (sup === "partial") score += 1;
    return score;
  }

  function suggestionText(data) {
    const counts = (data.stats && data.stats.support) || {};
    const lines = [
      "# 引证卫士修改建议",
      "",
      "参考文献 " + ((data.stats && data.stats.total) || 0) + " 条；支持度：" +
        ["support", "partial", "contradict", "no_evidence", "not_checked"]
          .map(function (k) { return k + " " + (counts[k] || 0); })
          .join(" / "),
      "",
    ];
    (data.references || []).forEach(function (item) {
      const p = item.parsed || {};
      const v = item.verify || {};
      const c = item.compliance || {};
      const sup = item.support || {};
      const supLabel = sup.label || "";
      const issues = (c.issues || []).filter(function (i) { return i.level === "error"; });
      const status = (v.status || "Unknown");
      const supportProblem = supLabel === "contradict" || supLabel === "partial";
      if (status === "Exact" && !issues.length && !supportProblem) return;
      const head = "[" + (item.index || "") + "] " + (p.title || item.raw || "");
      lines.push(head);
      if (status !== "Exact") {
        lines.push("  状态：" + status + (v.mismatches && v.mismatches.length ? "（" + v.mismatches.join(", ") + "）" : ""));
      }
      if (supportProblem) {
        lines.push(
          "  支持度：" + (supLabel === "contradict" ? "与引用句矛盾" : "仅部分支持") +
          (sup.reason ? " —— " + sup.reason : "")
        );
        if (sup.evidence) lines.push("  证据：" + sup.evidence);
      }
      issues.forEach(function (i) {
        lines.push("  格式：" + i.message + (i.suggestion ? " → " + i.suggestion : ""));
      });
      lines.push("");
    });
    return lines.join("\n");
  }

  function triageState(item) {
    const entry = (window.__triage || {})[String((item && item.index) || "")];
    return entry && TRIAGE[entry.state] ? entry.state : "";
  }

  function severityOf(item) {
    const status = (item.verify && item.verify.status) || "Unknown";
    const support = (item.support && item.support.label) || "";
    if (status === "Major" || support === "contradict") return "high";
    if (status === "Minor" || status === "Unverified" || support === "partial") return "medium";
    return "low";
  }

  function visibleItems(data) {
    const items = (data.references || []).filter(function (it) {
      return matches(it, data);
    });
    if (state.sort === "risk") {
      items.sort(function (a, b) { return riskScore(b) - riskScore(a); });
    } else if (state.sort === "compliance") {
      items.sort(function (a, b) { return ((a.compliance && a.compliance.score) || 0) - ((b.compliance && b.compliance.score) || 0); });
    } else {
      items.sort(function (a, b) { return (a.index || 0) - (b.index || 0); });
    }
    return items;
  }

  function matches(item, data) {
    const tri = triageState(item);
    if (state.triage === "none") {
      if (tri) return false;
    } else if (state.triage) {
      if (tri !== state.triage) return false;
    }
    if (state.severity && severityOf(item) !== state.severity) return false;
    if (state.fmt && !hasFormatError(item)) return false;
    if (state.needs && !needsAttention(item)) return false;
    if (state.sup) {
      const label = (item.support && item.support.label) || "";
      if (label !== state.sup) return false;
    }
    if (state.filter !== "all") {
      const st = (item.verify && item.verify.status) || "Unknown";
      if (st !== state.filter) return false;
    }
    if (!state.q) return true;
    const p = item.parsed || {};
    const hay = [
      p.title,
      (p.authors || []).join(" "),
      p.venue,
      p.year,
      item.raw,
    ]
      .join(" ")
      .toLowerCase();
    return hay.indexOf(state.q) !== -1;
  }

  function renderPager(pages, total, page) {
    const el = document.getElementById("ref-pager");
    if (!el) return;
    el.hidden = state.view !== "cards" || total === 0;
    if (el.hidden) return;
    let html = '<span class="pager-total">共 ' + total + ' 条</span>';
    html += '<button class="pager-btn" type="button" data-page="prev"' + (page <= 1 ? " disabled" : "") + ' aria-label="上一页">‹</button>';
    const win = 2;
    const a = Math.max(1, page - win);
    const b = Math.min(pages, page + win);
    if (a > 1) {
      html += '<button class="pager-btn" type="button" data-page="1">1</button>';
      if (a > 2) html += '<span class="pager-gap">…</span>';
    }
    for (let i = a; i <= b; i++) {
      html += '<button class="pager-btn' + (i === page ? " on" : "") + '" type="button" data-page="' + i + '">' + i + '</button>';
    }
    if (b < pages) {
      if (b < pages - 1) html += '<span class="pager-gap">…</span>';
      html += '<button class="pager-btn" type="button" data-page="' + pages + '">' + pages + '</button>';
    }
    html += '<button class="pager-btn" type="button" data-page="next"' + (page >= pages ? " disabled" : "") + ' aria-label="下一页">›</button>';
    el.innerHTML = html;
    el.querySelectorAll("button[data-page]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const v = btn.getAttribute("data-page");
        if (v === "prev") state.page = Math.max(1, page - 1);
        else if (v === "next") state.page = Math.min(pages, page + 1);
        else state.page = Number(v) || 1;
        const list = document.querySelector(".ref-workbench");
        if (list) list.scrollTop = 0;
        apply(window.__reportData || {});
      });
    });
  }

  function apply(data) {
    const items = visibleItems(data);
    const sig = [state.filter, state.q, state.sort, state.needs, state.fmt, state.sup, state.triage, state.severity].join("|");
    if (sig !== state._sig) { state._sig = sig; state.page = 1; }
    const total = items.length;
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    state.page = Math.min(Math.max(1, state.page || 1), pages);
    const start = (state.page - 1) * PAGE_SIZE;
    const pageItems = items.slice(start, start + PAGE_SIZE);

    const sevSel = document.getElementById("severity-filter");
    if (sevSel) sevSel.value = state.severity;
    document.getElementById("ref-empty").classList.toggle("hidden", total > 0);
    document.getElementById("ref-workbench").classList.toggle("hidden", state.view !== "cards" || total === 0);
    const detailEl = document.getElementById("ref-detail");
    if (detailEl && total === 0) {
      detailEl.innerHTML = '<div class="ref-detail-empty"><b>没有符合条件的条目</b><span>换个筛选条件，或清空搜索框再试。</span></div>';
    }
    document.getElementById("ref-table-wrap").classList.toggle("hidden", state.view !== "table" || total === 0);
    renderPager(pages, total, state.page);
    renderReaderNav(items, state.page, pages, start);

    if (state.view === "cards") {
      renderCards(pageItems, items);
    } else {
      restoreBody();
      renderTable(items);
    }
  }

  function renderReaderNav(items, page, pages, start) {
    const total = items.length;
    const text = document.getElementById("ref-progress-text");
    const bar = document.getElementById("reader-progress-bar");
    const track = document.getElementById("ref-minimap-track");
    const legend = document.getElementById("ref-minimap-legend");
    if (!track) return;
    if (text) {
      text.textContent = total
        ? "第 " + page + " / " + pages + " 页 · " + (start + 1) + "–" + Math.min(start + PAGE_SIZE, total) + " / " + total + " 条"
        : "0 / 0 条";
    }
    if (bar) bar.style.width = (pages ? (page / pages) * 100 : 0).toFixed(1) + "%";
    const counts = { high: 0, medium: 0, low: 0 };
    items.forEach(function (item) { counts[severityOf(item)] += 1; });
    const frag = document.createDocumentFragment();
    items.forEach(function (item, pos) {
      const sev = severityOf(item);
      const status = STATUS[(item.verify && item.verify.status) || "Unknown"] || STATUS.Unknown;
      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = "ref-minimap-cell rm-" + sev + (pos >= start && pos < start + PAGE_SIZE ? " on" : "");
      cell.dataset.pos = String(pos);
      cell.dataset.index = String(item.index || "");
      cell.setAttribute("role", "listitem");
      cell.title = "[" + (item.index || "") + "] " + status.label + " · " + SEVERITY[sev].label;
      cell.setAttribute("aria-label", "跳到第 " + (item.index || "") + " 条，" + SEVERITY[sev].label + "，" + status.label);
      frag.appendChild(cell);
    });
    track.innerHTML = "";
    track.appendChild(frag);
    track.onclick = function (ev) {
      const cell = ev.target.closest ? ev.target.closest(".ref-minimap-cell") : null;
      if (!cell) return;
      jumpToItemPos(Number(cell.dataset.pos));
    };
    if (legend) {
      legend.innerHTML = ["high", "medium", "low"].map(function (key) {
        return '<span class="rm-key rm-' + key + '" title="' + SEVERITY[key].hint + '"><i></i>' +
          SEVERITY[key].label + " <b>" + counts[key] + "</b></span>";
      }).join("") + (total ? '<span class="rm-tip">点击色块定位条目</span>' : "");
    }
  }

  function openEvidence(pos) {
    const items = window.__reportItems || [];
    const item = items[pos];
    if (!item) return;
    const v = item.verify || {};
    const p = item.parsed || {};
    const rows = [
      ["序号", item.index],
      ["核验状态", v.status],
      ["题名", p.title],
      ["作者", (p.authors || []).join("; ")],
      ["年份", p.year],
      ["来源", p.venue],
      ["DOI", p.doi],
      ["数据源", (v.sources || []).join(", ")],
      ["来源一致数", v.source_agreement],
      ["标题相似度", v.title_sim],
      ["作者匹配", v.author_match],
      ["比对题名", (v.best || {}).title],
      ["比对来源", [(v.best || {}).source, (v.best || {}).doi, (v.best || {}).venue].filter(Boolean).join(" · ")],
      ["备注", (v.notes || []).join("；")],
      ["字段差异", (v.mismatches || []).join("；")],
    ];
    const visible = rows
      .filter(function (r) { return r[1] !== undefined && r[1] !== null && r[1] !== ""; })
      .map(function (r) {
        return '<div class="drawer-row"><span class="drawer-key">' + esc(r[0]) + "</span><span>" + esc(String(r[1])) + "</span></div>";
      })
      .join("");
    const body = document.getElementById("drawer-body");
    const title = document.getElementById("drawer-title");
    if (title) title.textContent = "[" + (item.index || "") + "] 条目证据";
    if (body) {
      body.innerHTML =
        visible +
        (item.suggested_entry ? "<h4>建议条目</h4><pre>" + esc(item.suggested_entry) + "</pre>" : "") +
        renderSupportBlock(item.support) +
        "<h4>原始条目</h4><pre>" + esc(item.raw || "") + "</pre>" +
        "<h4>完整 JSON</h4><pre>" + esc(JSON.stringify(item, null, 2)) + "</pre>";
      const best = ((item.verify || {}).best || {});
      const claim = (item.support || {}).claim;
      const verified = item.verify || {};
      if (claim && best.title && (["Exact","Minor"].includes(verified.status) || Number(verified.title_sim)>=0.9)) {
        const action=document.createElement("button"), result=document.createElement("div");
        action.className="btn";action.textContent="获取被引全文并重新核对";
        action.onclick=async function(){
          action.disabled=true;action.textContent="正在获取开放全文并核对…";
          try {
            const response=await fetch("/api/support/fulltext",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({claim:claim,title:best.title,doi:best.doi||"",url:best.url||"",abstract:best.abstract||""})});
            const data=await response.json();if(!response.ok)throw new Error(data.detail||"取证失败");
            result.innerHTML='<p class="mono-sm">本次核对结果（原报告保留）</p>'+renderSupportBlock(data);
            action.textContent="重新获取全文证据";
          } catch(error){result.textContent=error.message;action.textContent="重试全文取证";}
          action.disabled=false;
        };
        body.prepend(action,result);
      }
    }
    const drawer = document.getElementById("evidence-drawer");
    if (drawer) {
      drawer.hidden = false;
      document.body.classList.add("drawer-open");
    }
  }

  function renderSupportBlock(sup) {
    if (!sup) return "";
    const labelMap = { support: "支持", partial: "部分支持", contradict: "矛盾", no_evidence: "无证据", not_checked: "未判定" };
    const sub = sup.sub_claims || null;
    const low = sup.low_confidence
      ? '<div class="lowconf">低置信 · 建议人工复核<span>' + esc(sup.review_hint || "") + "</span></div>"
      : "";
    let html = "<h4>支持度判定</h4>" + low + "<div class=\"drawer-support\">" +
      "<b>" + esc(labelMap[sup.label] || sup.label || "未判定") + "</b>" +
      (typeof sup.confidence === "number" ? "<span class=\"mono-sm\"> · 置信度 " + sup.confidence.toFixed(2) + "</span>" : "") +
      (sup.reason ? "<div class=\"mono-sm\" style=\"margin-top:4px\">" + esc(sup.reason) + "</div>" : "") +
      (sup.evidence ? "<div class=\"mono-sm\" style=\"margin-top:4px\">证据原句：" + esc(sup.evidence) + "</div>" : "") +
      "</div>";
    if (sup.evidence_level) {
      html += '<p><b>证据层级：' + esc(({fulltext:"被引论文全文片段",abstract:"被引论文摘要",none:"未取得证据"})[sup.evidence_level] || sup.evidence_level) + '</b></p>';
      if (/^https?:\/\//i.test(sup.evidence_source || "")) {
        html += '<a target="_blank" rel="noopener noreferrer" href="' + esc(sup.evidence_source) + '">打开被引论文来源</a>';
      }
      html += '<p class="mono-sm">' + esc(sup.evidence_limitation || "") + '</p>';
      (sup.retrieved_passages || []).forEach(function(p) {
        const located = (sup.evidence_locations || []).some(function(q){return q.page===p.page && q.text===p.text;});
        html += '<details' + (located?' open':'') + '><summary>PDF 第 ' + esc(String(p.page)) + ' 页 · ' + (p.kind==='table'?'提取表格':'正文片段') + (located?' · 判定原句所在片段':' · 检索候选') + '</summary><pre>' + esc(p.text) + '</pre></details>';
      });
      if (sup.numeric && sup.numeric.checked) {
        html += '<p class="mono-sm">数值初筛：' + sup.numeric.matched + '/' + sup.numeric.checked + ' 项出现对应数值；' + esc((sup.numeric.missing || []).join('、')) + '。数值出现不代表实验条件和统计口径一致。</p>';
      }
    }
    if (sub && sub.count > 1) {
      html += '<div class="mono-sm" style="margin-top:10px">这句话含 ' + sub.count +
        ' 个子结论（整句仍只给一个标签，建议逐条核对）</div><ul class="subclaims">' +
        (sub.parts || []).map(function (p) {
          const kind = ({ numeric: "数字", comparison: "比较", causal: "因果", statement: "陈述" })[p.kind] || p.kind;
          const nums = (p.numbers || []).map(function (n) { return n.raw; }).join("、");
          return "<li><span class=\"chip\">" + esc(kind) + "</span>" + esc(p.text) +
            (nums ? '<div class="mono-sm">数字：' + esc(nums) + "</div>" : "") + "</li>";
        }).join("") + "</ul>";
    }
    if (sub && sub.note) {
      html += '<div class="mono-sm" style="margin-top:6px">' + esc(sub.note) + "</div>";
    }
    return html;
  }

  function escPageText(text, quote) {
    const q = (quote || "").trim().slice(0, 40);
    const idx = q ? text.indexOf(q) : -1;
    if (idx < 0) return esc(text);
    const head = text.slice(Math.max(0, idx - 200), idx);
    const hit = text.slice(idx, idx + Math.max(quote.length, q.length));
    const tail = text.slice(idx + hit.length, idx + hit.length + 400);
    return esc(head) + "<mark>" + esc(hit) + "</mark>" + esc(tail);
  }

  async function openPageViewer(page, quote) {
    const modal = document.getElementById("page-viewer");
    if (!modal) return;
    const img = document.getElementById("page-viewer-img");
    const pre = document.getElementById("page-viewer-pre");
    const title = document.getElementById("page-viewer-title");
    const quoteEl = document.getElementById("page-viewer-quote");
    const note = document.getElementById("page-viewer-note");
    modal.hidden = false;
    document.body.classList.add("page-viewer-open");
    if (title) title.textContent = "第 " + page + " 页 · 页内证据";
    if (quoteEl) quoteEl.textContent = quote ? "正文引注句：" + quote : "这一页包含正文引注。";
    if (note) note.textContent = "图像在分析时渲染，原上传件已按隐私策略删除";
    setPageZoom(1);
    if (img) { img.removeAttribute("src"); img.alt = "第 " + page + " 页原图"; }
    if (pre) pre.textContent = "加载中…";
    try {
      const res = await fetch("/api/report/" + encodeURIComponent(jobId) + "/page/" + page);
      if (!res.ok) throw new Error(window.humanHttpError(res.status, null, "报告操作没有完成，请稍后重试"));
      const data = await res.json();
      if (img) img.src = data.image;
      if (pre) pre.innerHTML = escPageText(data.text || "（这一页没有可提取的文字层，请看左侧页图）", quote);
      const mark = pre && pre.querySelector("mark");
      if (mark && pre.parentElement) {
        const pane = pre.parentElement;
        const top = mark.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop;
        pane.scrollTop = Math.max(0, top - 90);
      }
    } catch (e) {
      if (pre) pre.innerHTML = '<span class="inline-note">这一页的页图没有保存（旧任务或非 PDF）。重新分析同一篇即可生成。</span>';
    }
  }

  function closePageViewer() {
    const modal = document.getElementById("page-viewer");
    if (modal) modal.hidden = true;
    document.body.classList.remove("page-viewer-open");
  }

  function setPageZoom(next) {
    pageZoom = Math.min(2.5, Math.max(0.5, Math.round(next * 100) / 100));
    const img = document.getElementById("page-viewer-img");
    const label = document.getElementById("page-viewer-zoom");
    if (img) {
      img.style.maxWidth = "none";
      img.style.width = Math.round(pageZoom * 100) + "%";
    }
    if (label) label.textContent = Math.round(pageZoom * 100) + "%";
  }

  function bindPageViewerZoom() {
    const zoomIn = document.getElementById("page-viewer-zoom-in");
    const zoomOut = document.getElementById("page-viewer-zoom-out");
    const zoomReset = document.getElementById("page-viewer-zoom-reset");
    if (zoomIn) zoomIn.addEventListener("click", function () { setPageZoom(pageZoom + 0.25); });
    if (zoomOut) zoomOut.addEventListener("click", function () { setPageZoom(pageZoom - 0.25); });
    if (zoomReset) zoomReset.addEventListener("click", function () { setPageZoom(1); });
  }

  function bindReaderNav() {
    const pageGo = document.getElementById("page-jump-go");
    const pageInput = document.getElementById("page-jump");
    const itemGo = document.getElementById("item-jump-go");
    const itemInput = document.getElementById("item-jump");
    function goPage() {
      if (!pageInput) return;
      if (!jumpToPage(pageInput.value)) {
        if (window.CiteGuard) window.CiteGuard.toast("请输入有效的页码");
        pageInput.focus();
      }
    }
    function goItem() {
      if (!itemInput) return;
      const n = Number(itemInput.value);
      if (!Number.isFinite(n) || n < 1) {
        if (window.CiteGuard) window.CiteGuard.toast("请输入有效的文献序号");
        itemInput.focus();
        return;
      }
      jumpToRef(n);
    }
    if (pageGo) pageGo.addEventListener("click", goPage);
    if (pageInput) pageInput.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); goPage(); } });
    if (itemGo) itemGo.addEventListener("click", goItem);
    if (itemInput) itemInput.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); goItem(); } });
  }

  function bindReportKeys() {
    if (document.__reportKeysBound) return;
    document.__reportKeysBound = true;
    document.addEventListener("keydown", function (e) {
      const active = document.activeElement;
      const tag = (active && active.tagName) || "";
      const search = document.getElementById("search");
      const viewer = document.getElementById("page-viewer");
      if (e.key === "/" && active !== search) {
        e.preventDefault();
        const refTab = document.querySelector('[data-summary-tab="refs"]');
        if (refTab && document.getElementById("ref-list") && document.getElementById("ref-list").offsetParent === null) refTab.click();
        if (search) search.focus();
      } else if (e.key === "Escape") {
        if (search) search.value = "";
        state.q = "";
        apply(window.__reportData || {});
      } else if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
        return;
      } else if (viewer && !viewer.hidden && (e.key === "+" || e.key === "=")) {
        e.preventDefault();
        setPageZoom(pageZoom + 0.25);
      } else if (viewer && !viewer.hidden && e.key === "-") {
        e.preventDefault();
        setPageZoom(pageZoom - 0.25);
      } else if (viewer && !viewer.hidden && e.key === "0") {
        e.preventDefault();
        setPageZoom(1);
      } else if (e.key === "f") {
        state.needs = !state.needs;
        state.sup = "";
        render(window.__reportData || {});
      } else if (e.key === "t") {
        state.view = state.view === "cards" ? "table" : "cards";
        const viewSel = document.getElementById("view");
        if (viewSel) viewSel.value = state.view;
        apply(window.__reportData || {});
      } else if (e.key === "j" || e.key === "k") {
        e.preventDefault();
        const refTab = document.querySelector('[data-summary-tab="refs"]');
        if (refTab && document.getElementById("ref-list") && document.getElementById("ref-list").offsetParent === null) refTab.click();
        moveReaderSelection(e.key === "j" ? 1 : -1);
      } else if (e.key === "p") {
        window.print();
      } else if (e.key >= "1" && e.key <= "5") {
        const order = ["all", "Exact", "Minor", "Major", "Unverified"];
        state.filter = order[Number(e.key) - 1];
        state.needs = false;
        render(window.__reportData || {});
      }
    });
  }

  let fixText = "";

  async function openFixPreview() {
    const modal = document.getElementById("fix-modal");
    if (!modal) return;
    const list = document.getElementById("fix-list");
    const note = document.getElementById("fix-note");
    const summary = document.getElementById("fix-summary");
    const dl = document.getElementById("fix-download");
    modal.hidden = false;
    document.body.classList.add("page-viewer-open");
    if (list) list.innerHTML = '<div class="inline-note">加载中…</div>';
    try {
      const res = await fetch("/api/report/" + encodeURIComponent(jobId) + "/fixed");
      if (!res.ok) throw new Error(window.humanHttpError(res.status, null, "报告操作没有完成，请稍后重试"));
      const data = await res.json();
      const items = (data.items || []).filter((it) => it.after);
      fixText = items.map((it) => "[" + it.index + "] " + it.after).join("\n");
      if (note) note.textContent = "共 " + data.summary.total + " 条，可重排 " + data.summary.changed + " 条，其中字段较完整 " + data.summary.safe + " 条";
      if (summary) summary.textContent = "带「缺」的条目字段不完整，请对照原文核对";
      if (dl) dl.href = "/api/report/" + encodeURIComponent(jobId) + "/fixed.txt";
      if (!items.length) {
        if (list) list.innerHTML = '<div class="inline-note">这份报告没有可重排的题录。</div>';
        return;
      }
      if (list) {
        list.innerHTML = items.map((it) => {
          const tags = (it.fixes || []).map((f) => '<span class="fix-tag">' + esc(f) + "</span>").join("");
          const miss = (it.missing || []).map((m) => '<span class="fix-tag warn">缺' + esc(m) + "</span>").join("");
          return (
            '<div class="fix-item">' +
            '<div class="fix-item-head"><b>第 ' + it.index + " 条</b>" +
            (it.safe ? '<span class="triage-pill todo">可复制</span>' : '<span class="triage-pill ignored">待核对</span>') +
            "</div>" +
            '<div class="fix-before">原文：' + esc(it.before || "（空）") + "</div>" +
            '<div class="fix-after">' + esc(it.after) + "</div>" +
            '<div class="fix-tags">' + tags + miss + "</div>" +
            "</div>"
          );
        }).join("");
      }
    } catch (e) {
      if (list) list.innerHTML = '<div class="inline-note">修订预览加载失败，请刷新后重试。</div>';
    }
  }

  function closeFixPreview() {
    const modal = document.getElementById("fix-modal");
    if (modal) modal.hidden = true;
    document.body.classList.remove("page-viewer-open");
  }

  let checksTrigger = null;

  const CHECKS_PANELS = {
    source: ["source-health"],
    figure: ["figure-checks"],
    support: ["support-summary"],
    citation: ["citation-consistency", "citation-coverage", "citation-panel"],
    charts: ["report-charts"],
    diff: ["diff-result"],
  };

  function checksTabs() {
    return Array.prototype.slice.call(document.querySelectorAll(".checks-tab"));
  }

  function visibleChecks(name) {
    return (CHECKS_PANELS[name] || []).some(function (id) {
      const el = document.getElementById(id);
      return el && !el.hidden && el.textContent.trim().length > 0;
    });
  }

  function activateChecksTab(name) {
    checksTabs().forEach(function (btn) {
      const on = btn.getAttribute("data-checks-tab") === name;
      btn.classList.toggle("on", on);
      btn.setAttribute("aria-selected", on ? "true" : "false");
    });
    document.querySelectorAll(".checks-pane").forEach(function (pane) {
      pane.classList.toggle("on", pane.getAttribute("data-checks-pane") === name);
    });
    const body = document.querySelector(".checks-body");
    if (body) body.scrollTop = 0;
    window.requestAnimationFrame(function () {
      if (window.CGCharts && window.CGCharts.resize) window.CGCharts.resize();
    });
  }

  function syncChecksTabs() {
    let firstVisible = null;
    checksTabs().forEach(function (btn) {
      const name = btn.getAttribute("data-checks-tab");
      const has = visibleChecks(name);
      btn.hidden = !has;
      if (has && !firstVisible) firstVisible = name;
    });
    const empty = document.getElementById("checks-empty");
    if (empty) empty.hidden = Boolean(firstVisible);
    const active = document.querySelector(".checks-tab.on");
    if ((!active || active.hidden) && firstVisible) activateChecksTab(firstVisible);
  }

  function openChecksDrawer() {
    const drawer = document.getElementById("checks-drawer");
    if (!drawer) return;
    checksTrigger = document.activeElement;
    syncChecksTabs();
    drawer.hidden = false;
    document.body.classList.add("checks-open");
    const active = document.querySelector(".checks-tab.on") || document.querySelector(".checks-tab");
    if (active) active.focus();
  }

  function closeChecksDrawer() {
    const drawer = document.getElementById("checks-drawer");
    if (!drawer) return;
    drawer.hidden = true;
    document.body.classList.remove("checks-open");
    if (checksTrigger && typeof checksTrigger.focus === "function") checksTrigger.focus();
    checksTrigger = null;
  }

  window.__syncChecksTabs = syncChecksTabs;
  window.__openChecks = function (name) {
    openChecksDrawer();
    if (name) activateChecksTab(name);
    syncChecksTabs();
  };

  function closeEvidence() {    const drawer = document.getElementById("evidence-drawer");
    if (drawer) drawer.hidden = true;
    document.body.classList.remove("drawer-open");
  }

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") { closeEvidence(); closeRefDrawer(); closePageViewer(); closeFixPreview(); closeChecksDrawer(); }
  });

  const checksOpenBtn = document.getElementById("open-checks");
  if (checksOpenBtn) checksOpenBtn.addEventListener("click", openChecksDrawer);
  const checksCloseBtn = document.getElementById("checks-close");
  if (checksCloseBtn) checksCloseBtn.addEventListener("click", closeChecksDrawer);
  const checksDrawer = document.getElementById("checks-drawer");
  if (checksDrawer) {
    checksDrawer.addEventListener("click", function (e) {
      if (e.target === checksDrawer || e.target.getAttribute("data-checks-close") === "1") closeChecksDrawer();
    });
  }
  checksTabs().forEach(function (btn) {
    btn.addEventListener("click", function () {
      activateChecksTab(btn.getAttribute("data-checks-tab"));
    });
  });
  syncChecksTabs();

  const refBackdrop = document.getElementById("ref-drawer-backdrop");
  if (refBackdrop) refBackdrop.addEventListener("click", closeRefDrawer);
  const refCloseBtn = document.getElementById("ref-drawer-close");
  if (refCloseBtn) refCloseBtn.addEventListener("click", closeRefDrawer);
  const pvClose = document.getElementById("page-viewer-close");
  if (pvClose) pvClose.addEventListener("click", closePageViewer);
  const pvModal = document.getElementById("page-viewer");
  if (pvModal) {
    pvModal.addEventListener("click", function (e) {
      if (e.target === pvModal) closePageViewer();
    });
  }

  const fixBtn = document.getElementById("btn-fix-preview");
  if (fixBtn) fixBtn.addEventListener("click", openFixPreview);
  const fixClose = document.getElementById("fix-close");
  if (fixClose) fixClose.addEventListener("click", closeFixPreview);
  const fixModal = document.getElementById("fix-modal");
  if (fixModal) {
    fixModal.addEventListener("click", function (e) {
      if (e.target === fixModal) closeFixPreview();
    });
  }
  const fixCopy = document.getElementById("fix-copy");
  if (fixCopy) {
    fixCopy.addEventListener("click", async function () {
      const ok = await window.CiteGuard.copyText(fixText);
      window.CiteGuard.toast(ok ? "修订后的参考文献已复制" : "复制失败，请手动选择");
    });
  }

  let drawerBody = null;
  let drawerCard = null;

  function closeRefDrawer() {
    const drawer = document.getElementById("ref-drawer");
    const backdrop = document.getElementById("ref-drawer-backdrop");
    if (!drawer || drawer.hidden) return;
    if (drawerBody && drawerCard) drawerCard.appendChild(drawerBody);
    drawer.classList.remove("open");
    drawer.hidden = true;
    if (backdrop) backdrop.hidden = true;
    drawerBody = null;
    drawerCard = null;
    document.querySelectorAll("#ref-list .ref.open").forEach(function (el) {
      el.classList.remove("open");
    });
  }

  function repairBlock(item) {
    const wrap = document.createElement("div");
    wrap.className = "drawer-repair";
    const repair = item.repair || {};
    if (repair.state === "fixed") {
      wrap.innerHTML = '<div class="inline-note">这条已记录修复视图；可在报告顶部撤销（30 分钟内），原始条目仍保留。</div>';
    } else {
      wrap.innerHTML = '<button class="btn btn-sm btn-ghost" type="button" data-repair-index="' +
        (item.index || "") + '">修复此条</button>';
    }
    return wrap;
  }

  function openRefDrawer(pos) {
    const items = window.__reportItems || [];
    const item = items[pos];
    const card = document.querySelector('#ref-list .ref[data-pos="' + pos + '"]');
    const drawer = document.getElementById("ref-drawer");
    const body = document.getElementById("ref-drawer-body");
    const backdrop = document.getElementById("ref-drawer-backdrop");
    if (!item || !card || !drawer || !body) return;
    closeRefDrawer();
    const p = item.parsed || {};
    const v = item.verify || {};
    const st = STATUS[v.status] || STATUS.Unknown;
    body.innerHTML =
      '<div class="ref-detail-head"><span class="ref-idx">[' + (item.index || "") + "]</span>" +
      '<span class="pill ' + st.cls + '"><i></i>' + st.label + "</span>" +
      '<button class="btn btn-sm btn-ghost" type="button" data-detail-evidence="' + pos + '">证据抽屉</button>' +
      "</div>" +
      '<h3 class="ref-drawer-title">' + esc(p.title || short(item.raw, 160)) + "</h3>" +
      '<div class="ref-drawer-sub">' + esc((p.authors || []).join(", ") || "（未解析作者）") + " · " + esc(p.year || "") +
      (p.venue ? " · " + esc(p.venue) : "") + "</div>";
    body.appendChild(triageControls(item, pos));
    body.appendChild(repairBlock(item));
    body.appendChild(replacementBlock(item));
    const node = card.querySelector(".ref-body");
    if (node) {
      body.appendChild(node);
      drawerBody = node;
      drawerCard = card;
    }
    const cited = item.cited_in || [];
    const cites = document.createElement("div");
    cites.className = "drawer-cites";
    if (cited.length) {
      cites.innerHTML = '<div class="mono-sm">正文引用 ' + cited.length + " 处</div>" +
        cited.map(function (c) {
          const page = c.page ? "第 " + c.page + " 页" : "页码未定位";
          return '<div class="drawer-cite"><span class="dc-meta">' + esc(c.key || "") + " · " + page + "</span>" +
            '<span class="dc-sentence">' + esc(c.sentence || "") + "</span></div>";
        }).join("");
    } else {
      cites.innerHTML = '<div class="inline-note">正文里没有找到对这条的引用（编号 ' + (item.index || "?") + "）。</div>";
    }
    body.appendChild(cites);
    card.classList.add("open");
    drawer.hidden = false;
    if (backdrop) backdrop.hidden = false;
    requestAnimationFrame(function () { drawer.classList.add("open"); });
    const evBtn = body.querySelector("[data-detail-evidence]");
    if (evBtn) evBtn.addEventListener("click", function () { openEvidence(pos); });
    body.scrollTop = 0;
  }

  function replacementBlock(item) {
    const wrap = document.createElement("div");
    wrap.className = "drawer-replace";
    wrap.innerHTML =
      '<div class="mono-sm">这句话没有合适的文献支撑？按引用语境检索候选</div>' +
      '<button class="btn btn-sm btn-ghost replace-btn" type="button">找替代文献</button>' +
      '<div class="replace-list"></div>';
    const btn = wrap.querySelector(".replace-btn");
    const list = wrap.querySelector(".replace-list");
    btn.addEventListener("click", async function () {
      btn.disabled = true;
      btn.textContent = "检索中…";
      try {
        const res = await fetch(
          "/api/report/" + encodeURIComponent(jobId) + "/replacement?index=" + encodeURIComponent(item.index),
          { headers: { Accept: "application/json" } }
        );
        const data = await res.json();
        if (!res.ok) throw new Error(window.humanHttpError(res.status, data.detail, "报告操作没有完成，请稍后重试"));
        const items = data.candidates || [];
        if (!items.length) {
          list.innerHTML = '<div class="inline-note">没有找到可推荐的候选。可以换一句更具体的引用句再试。</div>';
        } else {
          list.innerHTML = items.map(function (c) {
            const doi = (c.doi || "").replace(/^https?:\/\/(dx\.)?doi\.org\//, "");
            return '<div class="replace-item">' +
              '<div class="replace-title">' + esc(c.title || "") + "</div>" +
              '<div class="mono-sm">' + esc([c.venue, c.year, c.source].filter(Boolean).join(" · ")) + "</div>" +
              '<pre class="replace-entry">' + esc(c.entry || "") + "</pre>" +
              '<div class="replace-actions">' +
              (c.entry ? '<button class="btn btn-sm btn-ghost" type="button" data-copy-entry>复制条目</button>' : "") +
              (doi ? '<a class="btn btn-sm btn-ghost" href="https://doi.org/' + encodeURIComponent(doi) + '" target="_blank" rel="noopener">打开 DOI</a>' : "") +
              "</div></div>";
          }).join("") +
            '<div class="inline-note">' + esc(data.note || "") + "</div>";
          list.querySelectorAll("[data-copy-entry]").forEach(function (b) {
            b.addEventListener("click", function () {
              const pre = b.closest(".replace-item").querySelector(".replace-entry");
              if (pre && navigator.clipboard) {
                navigator.clipboard.writeText(pre.textContent || "").then(function () {
                  window.CiteGuard.toast("已复制候选条目");
                });
              }
            });
          });
        }
      } catch (e) {
        list.innerHTML = '<div class="inline-note">检索失败：' + esc(e.message) + "</div>";
      }
      btn.disabled = false;
      btn.textContent = "重新检索";
    });
    return wrap;
  }

  function triageControls(item, pos) {
    const wrap = document.createElement("div");
    wrap.className = "drawer-triage";
    const current = triageState(item);
    wrap.innerHTML = '<div class="mono-sm">处理状态 · 修完再复检，diff 会自动把已解决的标为已修</div>' +
      '<div class="triage-btns">' +
      Object.keys(TRIAGE).map(function (key) {
        return '<button class="btn btn-sm triage-btn' + (current === key ? " on " + TRIAGE[key].cls : "") +
          '" type="button" data-triage="' + key + '">' + TRIAGE[key].label + "</button>";
      }).join("") +
      "</div>";
    wrap.querySelectorAll("[data-triage]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        setTriageState(item, pos, btn.getAttribute("data-triage"));
      });
    });
    return wrap;
  }

  async function setTriageState(item, pos, nextState) {
    try {
      const res = await fetch("/api/report/" + encodeURIComponent(jobId) + "/triage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ index: item.index, state: nextState }),
      });
      if (!res.ok) throw new Error(window.humanHttpError(res.status, null, "报告操作没有完成，请稍后重试"));
      const data = await res.json();
      window.__triage = data.items || {};
      updateTriageCounts();
    } catch (e) {
      window.CiteGuard.toast("保存处理状态失败：" + e.message);
      return;
    }
    const card = document.querySelector('#ref-list .ref[data-pos="' + pos + '"]');
    if (card) {
      const tags = card.querySelector(".ref-tags");
      let pill = tags && tags.querySelector(".triage-pill");
      if (!pill && tags) {
        pill = document.createElement("span");
        pill.className = "pill triage-pill";
        pill.innerHTML = "<i></i>";
        tags.appendChild(pill);
      }
      if (pill) {
        pill.className = "pill triage-pill " + TRIAGE[nextState].cls;
        pill.innerHTML = "<i></i>" + TRIAGE[nextState].label;
      }
    }
    document.querySelectorAll("#ref-drawer [data-triage]").forEach(function (btn) {
      const on = btn.getAttribute("data-triage") === nextState;
      btn.classList.toggle("on", on);
      Object.keys(TRIAGE).forEach(function (key) { btn.classList.remove(TRIAGE[key].cls); });
      if (on) btn.classList.add(TRIAGE[nextState].cls);
    });
    window.CiteGuard.toast("已标记为「" + TRIAGE[nextState].label + "」");
  }

  function renderCards(pageItems, allItems) {
    const store = allItems || pageItems;
    window.__reportItems = store;
    document.getElementById("ref-list").innerHTML = pageItems
      .map(function (item) {
        const pos = store.indexOf(item);
        const p = item.parsed || {};
        const v = item.verify || {};
        const c = item.compliance || {};
        const st = STATUS[v.status] || STATUS.Unknown;
        const best = v.best || {};
        const url = best.url || (best.doi ? "https://doi.org/" + best.doi : "");
        const issues = (c.issues || [])
          .map(function (i) {
            return '<li class="' + esc(i.level) + '">' + esc(i.message) + (i.suggestion ? '<span class="sugg">建议：' + esc(i.suggestion) + "</span>" : "") + "</li>";
          })
          .join("");
        const unmatched = v.status === "Unverified" || v.status === "Unknown";
        const evidence = unmatched
          ? ["数据库中没有足够相似的记录，未做字段比对"]
          : [
              "标题相似度 " + (v.title_sim == null ? "—" : Number(v.title_sim).toFixed(2)),
              "年份 " + (v.year_match ? "一致" : "不一致/未知"),
              "作者匹配 " + (v.author_match == null ? "—" : Number(v.author_match).toFixed(2)),
            ];
        if (url && !unmatched) evidence.push('<a href="' + esc(url) + '" target="_blank" rel="noopener">查看证据</a>');
        if (v.doi_status === "exists_elsewhere") {
          evidence.push('<a href="https://doi.org/' + encodeURIComponent(p.doi || "") + '" target="_blank" rel="noopener">DOI 原文页</a>');
        }
        if (unmatched) {
          const query = encodeURIComponent((p.title || item.raw || "").slice(0, 80));
          evidence.push(
            '<a href="https://xueshu.baidu.com/s?wd=' + query + '" target="_blank" rel="noopener">百度学术</a>',
            '<a href="https://scholar.google.com/scholar?q=' + query + '" target="_blank" rel="noopener">Google Scholar</a>',
            '<a href="https://api.crossref.org/works?query.bibliographic=' + query + '" target="_blank" rel="noopener">Crossref</a>'
          );
        }
        const sup = item.support;
        const supInfo = sup ? SUPPORT[sup.label] : null;
        const supPill = '<span class="pill ' + (supInfo ? supInfo.cls : "unknown") + '"><i></i>支持度 ' + (supInfo ? supInfo.label : "未检测") + "</span>";
        const sources = v.sources || [];
        const tri = triageState(item);
        const triagePill = tri
          ? '<span class="pill ' + TRIAGE[tri].cls + ' triage-pill"><i></i>' + TRIAGE[tri].label + "</span>"
          : "";
        const isWeb = sources.some(function (x) { return x.indexOf("url:") === 0; });
        if (isWeb) {
          evidence.length = 0;
          evidence.push("网页引文：已检查链接可达性与页面标题");
          if (v.title_sim != null) evidence.push("页面标题相似度 " + Number(v.title_sim).toFixed(2));
          if (p.url) evidence.push('<a href="' + esc(p.url) + '" target="_blank" rel="noopener">打开引文链接</a>');
          if (unmatched) {
            const webQuery = encodeURIComponent((p.title || item.raw || "").slice(0, 80));
            evidence.push(
              '<a href="https://xueshu.baidu.com/s?wd=' + webQuery + '" target="_blank" rel="noopener">百度学术</a>',
              '<a href="https://scholar.google.com/scholar?q=' + webQuery + '" target="_blank" rel="noopener">Google Scholar</a>'
            );
          }
        }
        const urlPills = [];
        if (v.source_agreement >= 2) {
          urlPills.push('<span class="pill ok" title="OpenAlex / Crossref / arXiv / DataCite 等独立索引对题名与年份的结论一致"><i></i>' +
            v.source_agreement + ' 个来源一致</span>');
        }
        if (sources.indexOf("url:live") !== -1 && v.status === "Exact") {
          urlPills.push('<span class="pill ok"><i></i>网页链接已核</span>');
        }
        if (sources.indexOf("url:dead") !== -1 || sources.indexOf("url:blocked") !== -1) {
          urlPills.push('<span class="pill warn"><i></i>链接失效/受限</span>');
        }
        if (sources.indexOf("url:mismatch") !== -1) {
          urlPills.push('<span class="pill warn"><i></i>页面标题不一致</span>');
        }
        const localPill = sources.indexOf("local") !== -1
          ? '<span class="pill ok"><i></i>本地题录库</span>'
          : "";
        const retractPill = v.retracted
          ? '<span class="pill warn" title="OpenAlex 撤稿标记；引用前请核对原文与撤稿声明"><i></i>该文献已撤稿</span>'
          : "";
        const corrPill = item.retraction && item.retraction.status === "corrected"
          ? '<span class="pill warn" title="Crossref 记录了勘误或更新关系"><i></i>有勘误/更新</span>'
          : "";
        const provPills = [];
        if (sources.indexOf("doi:landing") !== -1) {
          provPills.push('<span class="pill warn"><i></i>中国 DOI 平台 · 卷期页未核对</span>');
        }
        if (sources.indexOf("doi:datacite") !== -1) {
          provPills.push('<span class="pill warn"><i></i>DataCite · 卷期页未核对</span>');
        }
        if (provPills.length) {
          evidence.push("元数据来源：" + (sources.indexOf("doi:landing") !== -1 ? "中国 DOI 平台" : "DataCite") + "（题名/作者可核，卷期页可能缺）");
        }
        const supBlock = supInfo
          ? '<div class="ref-raw" style="margin-top:8px">引用句：' + esc(sup.claim || "") + "</div>" +
            '<div class="ref-evidence">判定理由：' + esc(sup.reason || "") +
            (sup.evidence ? " · 证据：" + esc(sup.evidence) : "") + "</div>"
          : "";
        const suggestBlock = item.suggested_entry
          ? '<div class="ref-suggest">' +
              '<div class="mono-sm">按数据库元数据生成的规范条目（核对后替换）</div>' +
              '<code>' + esc(item.suggested_entry) + "</code>" +
              '<button class="btn btn-sm btn-ghost ref-copy" type="button" data-copy="' + esc(item.suggested_entry) + '">复制</button>' +
            "</div>"
          : "";
        const manualTitle = (item.parsed && item.parsed.title) || "";
        const addToLibBtn = manualTitle
          ? ' <button class="btn btn-sm btn-ghost ref-to-library" type="button" data-title="' + esc(manualTitle) +
            '" data-authors="' + esc((p.authors || []).join("；")) + '" data-year="' + esc(p.year || "") +
            '" data-venue="' + esc(p.venue || "") + '" data-doi="' + esc(p.doi || "") + '">加入题录库</button>'
          : "";
        const manualLinks = (v.status === "Unverified" && manualTitle)
          ? '<div class="ref-note">人工核对入口：<a style="color:var(--accent)" target="_blank" rel="noopener" href="https://kns.cnki.net/kns8s/defaultresult/index?kw=' +
              encodeURIComponent(manualTitle) + '">知网检索</a> · <a style="color:var(--accent)" target="_blank" rel="noopener" href="https://xueshu.baidu.com/s?wd=' +
              encodeURIComponent(manualTitle) + '">百度学术</a> · <a style="color:var(--accent)" target="_blank" rel="noopener" href="https://s.wanfangdata.com.cn/paper?q=' +
              encodeURIComponent(manualTitle) + '">万方</a> · <a style="color:var(--accent)" target="_blank" rel="noopener" href="https://ss.zhizhen.com/s?sw=' +
              encodeURIComponent(manualTitle) + '">超星发现</a>' +
              (/[\u4e00-\u9fff]/.test(manualTitle)
                ? "（中文文献不在 OpenAlex/Crossref 覆盖范围，开放索引查不到属正常，需人工核对）"
                : "") +
              addToLibBtn +
            "</div>"
          : "";
        const webNote = isWeb && v.status === "Unverified"
          ? (sources.indexOf("url:dead") !== -1
              ? "引文给出的网页链接已失效（可能链接腐化或站点迁移）：请核对最新地址；链接失效不等同于伪造。"
              : sources.indexOf("url:blocked") !== -1
                ? "网页链接需要登录或拒绝访问，无法自动核验，请人工打开核对。"
                : sources.indexOf("url:mismatch") !== -1
                  ? "网页链接可访问，但页面标题与引文题名不一致，请核对是否同一页面。"
                  : "网页链接可访问，但返回内容不是可读网页（PDF/附件），请人工打开核对。")
          : "";
        const issueList = c.issues || [];
        const errCount = issueList.filter(function (i) { return i.level === "error"; }).length;
        const rep = item.repair || {};
        const displayRaw = rep.state === "fixed" && rep.after ? rep.after : item.raw;
        const repairPill = rep.state === "fixed" ? '<span class="pill ok">已修复</span>' : "";
        const flagText = errCount ? errCount + " 处格式错误" : (issueList.length ? issueList.length + " 条建议" : "格式通过");
        const noteBlock = webNote
          ? '<div class="ref-note">' + esc(webNote) + "</div>"
          : (v.status === "Unverified" || v.status === "Unknown")
            ? '<div class="ref-note">' +
                (v.status === "Unverified"
                  ? "没有找到足够相似的数据库记录：可能是该文献未被 OpenAlex / Crossref 收录，也可能是引文本身有误。请用上面的链接人工核对后再改。"
                  : "本次核验没有拿到数据源的有效响应（网络或数据源问题），不能据此判断引文真伪。") +
              "</div>"
            : "";
        return (
          '<article class="ref ' + st.cls + '" data-pos="' + pos + '" tabindex="0" role="button" aria-selected="false">' +
            '<div class="ref-row">' +
              '<label class="ref-select-wrap" title="选择用于批量修复"><input class="ref-select" type="checkbox" data-pos="' + pos + '" data-index="' + (item.index || "") + '" aria-label="选择第 ' + (item.index || "") + ' 条"></label>' +
              '<span class="ref-idx">[' + (item.index || "") + "]</span>" +
              '<div class="ref-main">' +
                '<div class="ref-title">' + esc(p.title || short(item.raw, 120)) + "</div>" +
                '<div class="ref-sub">' + esc((p.authors || []).join(", ") || "（未解析作者）") + " · " + esc(p.year || "") + (p.venue ? " · " + esc(p.venue) : "") + "</div>" +
                '<div class="ref-tags">' +
                  '<span class="pill ' + st.cls + '"><i></i>' + st.label + "</span>" +
                  repairPill + supPill + triagePill + localPill + retractPill + corrPill + provPills.join("") + urlPills.join("") +
                "</div>" +
              "</div>" +
              '<div class="ref-side">' +
                '<span class="ref-score">' + (c.score == null ? "—" : c.score) + "<i>/100</i></span>" +
                '<span class="ref-flag' + (errCount ? " bad" : "") + '">' + flagText + "</span>" +
                '<span class="ref-arrow" aria-hidden="true">›</span>' +
                '<button class="btn btn-sm btn-ghost ref-evidence" type="button" data-pos="' + pos + '" title="查看该条目的全部证据字段">证据</button>' +
              "</div>" +
            "</div>" +
            '<div class="ref-body">' +
              '<div class="ref-raw">' + esc(displayRaw) + "</div>" +
              '<div class="ref-evidence">' + evidence.map(function (x) { return "<span>" + x + "</span>"; }).join("") + "</div>" +
              supBlock +
              noteBlock +
              manualLinks +
              (issues ? '<ul class="issues">' + issues + "</ul>" : '<div class="clean">本规则集未发现字段/标点问题（不覆盖页码连接号、卷期互换等排版与语义错误）</div>') +
              suggestBlock +
            "</div>" +
          "</article>"
        );
      })
      .join("");

    document.querySelectorAll(".ref-toggle").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const art = btn.closest(".ref");
        const open = art.classList.toggle("open");
        btn.setAttribute("aria-expanded", open ? "true" : "false");
        const label = btn.querySelector("span");
        if (label) label.textContent = open ? "收起" : "详情";
      });
    });

    document.querySelectorAll("#ref-list .ref").forEach(function (art) {
      art.addEventListener("click", function (ev) {
        if (ev.target.closest("button, a, input, label")) return;
        openRefDrawer(Number(art.getAttribute("data-pos") || 0));
      });
      art.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          openRefDrawer(Number(art.getAttribute("data-pos") || 0));
        }
      });
    });

    document.querySelectorAll(".ref-evidence").forEach(function (btn) {
      btn.addEventListener("click", function () {
        openEvidence(Number(btn.dataset.pos || 0));
      });
    });

    document.querySelectorAll(".ref-copy").forEach(function (btn) {
      btn.addEventListener("click", function () {
        window.CiteGuard.copyText(btn.dataset.copy || "").then(function (ok) {
          window.CiteGuard.toast(ok ? "已复制规范条目" : "复制失败，请手动选择");
        });
      });
    });
  }

  function renderTable(items) {
    const tbody = document.querySelector("#ref-table tbody");
    if (!tbody) return;
    tbody.innerHTML = items
      .map(function (item) {
        const p = item.parsed || {};
        const v = item.verify || {};
        const c = item.compliance || {};
        const st = STATUS[v.status] || STATUS.Unknown;
        const sup = item.support;
        const supInfo = sup ? SUPPORT[sup.label] : null;
        return (
          "<tr>" +
            "<td class='mono-sm'>" + (item.index || "") + "</td>" +
            '<td><span class="pill ' + st.cls + '"><i></i>' + st.label + "</span>" +
              (v.retracted ? ' <span class="pill warn">撤稿</span>' : "") + "</td>" +
            '<td><span class="pill ' + (supInfo ? supInfo.cls : "unknown") + '">' + (supInfo ? supInfo.label : "—") + "</span></td>" +
            "<td>" + esc(short(p.title || item.raw, 60)) + "</td>" +
            "<td class='mono-sm'>" + esc(p.year || "") + "</td>" +
            "<td class='mono-sm'>" + esc(short(p.venue || "", 24)) + "</td>" +
            "<td class='mono-sm'>" + (c.score == null ? "—" : c.score) + "</td>" +
          "</tr>"
        );
      })
      .join("");
  }
})();

/* Export a selected slice of the saved report as CSV. */
function csvCell(value) {
  const text = String(value == null ? "" : value).replace(/"/g, '""');
  return '"' + text + '"';
}

const EXPORT_SCOPE_LABELS = {
  all: "全部条目",
  problems: "仅问题条目",
  fixed: "仅已修条目",
};

function exportScope() {
  const select = document.getElementById("export-scope");
  const value = select ? select.value : "problems";
  return EXPORT_SCOPE_LABELS[value] ? value : "problems";
}

function isProblemItem(item) {
  if (!item) return false;
  const v = item.verify || {};
  const support = (item.support || {}).label || "";
  const issues = (item.compliance || {}).issues || [];
  const hasIssue = issues.some(function (issue) {
    const level = String((issue && issue.level) || "").toLowerCase();
    return level === "error" || level === "warning";
  });
  return (v.status || "Unknown") !== "Exact" || ["contradict", "partial", "no_evidence"].indexOf(support) >= 0 || hasIssue;
}

function triageFor(item) {
  const entry = (window.__triage || {})[String((item && item.index) || "")];
  return entry && entry.state ? entry.state : "";
}

function isFixedItem(item) {
  if (!item) return false;
  if (item.repair && item.repair.state === "fixed") return true;
  return triageFor(item) === "fixed";
}

function problemFields(item) {
  const issues = (item && item.compliance && item.compliance.issues) || [];
  const fields = [];
  issues.forEach(function (issue) {
    const level = String((issue && issue.level) || "").toLowerCase();
    const field = (issue && issue.field) || "";
    if ((level === "error" || level === "warning") && field && fields.indexOf(field) < 0) fields.push(field);
  });
  return fields.join("；");
}

function exportFailure(message, nextStep) {
  const tail = nextStep || "请检查浏览器是否允许下载，或改用「复制参考文献表」/「打印 / 存 PDF」。";
  const full = message + " " + tail;
  if (window.CiteGuard && typeof window.CiteGuard.toast === "function") {
    window.CiteGuard.toast(full);
  } else {
    console.warn(full);
  }
}

function downloadTextFile(text, filename) {
  const blob = new Blob([text], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function manualCsv() {
  const data = window.__reportData || {};
  const scope = exportScope();
  const refs = (data.references || []).filter(function (item) {
    if (scope === "problems") return isProblemItem(item);
    if (scope === "fixed") return isFixedItem(item);
    return true;
  });
  if (!refs.length) {
    exportFailure(
      "当前范围「" + EXPORT_SCOPE_LABELS[scope] + "」没有可导出的条目。",
      "请切换范围；若选择“仅已修”，请先在条目详情里应用修复。"
    );
    return;
  }
  const rows = [["序号", "状态", "支持度", "题名", "作者", "年份", "期刊/来源", "问题字段", "核验说明", "修复状态", "引文原文", "人工检索"]];
  refs.forEach(function (item) {
    const v = item.verify || {};
    const p = item.parsed || {};
    const support = (item.support || {}).label || "";
    const repair = (item.repair && item.repair.state) || triageFor(item) || "";
    const title = p.title || "";
    const links = [
      "https://kns.cnki.net/kns8s/defaultresult/index?kw=" + encodeURIComponent(title),
      "https://s.wanfangdata.com.cn/paper?q=" + encodeURIComponent(title),
      "https://ss.zhizhen.com/s?sw=" + encodeURIComponent(title),
      "https://xueshu.baidu.com/s?wd=" + encodeURIComponent(title),
    ].join(" ");
    rows.push([
      item.index || "",
      v.status || "",
      support,
      title,
      (p.authors || []).join("; "),
      p.year || "",
      p.venue || "",
      problemFields(item),
      v.reason || (item.support || {}).reason || "",
      repair,
      item.raw || "",
      links,
    ]);
  });
  const csv = "\ufeff" + rows.map(function (row) { return row.map(csvCell).join(","); }).join("\r\n");
  const root = document.getElementById("report-root");
  const job = (root && root.dataset.jobId) || "report";
  try {
    downloadTextFile(csv, "citeguard-" + job + "-" + scope + ".csv");
  } catch (err) {
    exportFailure("CSV 导出失败：" + (err && err.message ? err.message : "未知错误"));
  }
}

const manualCsvBtn = document.getElementById("manual-csv");
if (manualCsvBtn) {
  manualCsvBtn.addEventListener("click", manualCsv);
}

/* Re-check diff against an earlier report. */
(function () {
  const btn = document.getElementById("btn-diff");
  const picker = document.getElementById("diff-picker");
  const select = document.getElementById("diff-against");
  const runBtn = document.getElementById("btn-diff-run");
  const result = document.getElementById("diff-result");
  if (!btn || !select || !picker || !runBtn || !result) return;

  const rootEl = document.getElementById("report-root");
  const currentJobId = (rootEl && rootEl.dataset.jobId) || "";

  const KIND = {
    resolved: "\u5df2\u89e3\u51b3",
    fixed: "\u5df2\u89e3\u51b3",
    new: "\u65b0\u589e",
    still: "\u4ecd\u5b58\u5728",
    status: "\u72b6\u6001\u53d8\u5316",
    support: "\u652f\u6301\u5ea6\u53d8\u5316",
    unchanged: "\u65e0\u53ef\u89c1\u53d8\u5316",
  };

  function esc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  function escAttr(s) {
    return esc(s).replace(/"/g, "&quot;");
  }

  function fmt(value) {
    return value === null || value === undefined || value === "" ? "\u2014" : String(value);
  }

  function count(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
  }

  function fieldRow(label, oldValue, newValue) {
    const before = fmt(oldValue);
    const after = fmt(newValue);
    if (before === after) return "";
    return '<div class="diff-field"><dt>' + esc(label) + "</dt><dd>" +
      '<span class="diff-old">' + esc(before) + "</span>" +
      '<span class="diff-arrow" aria-hidden="true">\u2192</span>' +
      '<span class="diff-new">' + esc(after) + "</span>" +
      "</dd></div>";
  }

  function issueGroup(title, cls, issues) {
    if (!issues || !issues.length) return "";
    const rows = issues.map(function (issue) {
      const level = String((issue && issue.level) || "").toLowerCase();
      return '<li class="diff-issue ' + esc(level) + '">' +
        '<span class="diff-field-name">' + esc((issue && issue.field) || "\u2014") + "</span>" +
        '<span class="diff-issue-level">' + esc(level || "\u2014") + "</span>" +
        '<span class="diff-issue-message">' + esc((issue && issue.message) || "") + "</span>" +
        "</li>";
    }).join("");
    return '<section class="diff-issue-group ' + cls + '"><h4>' + esc(title) + "</h4><ul>" + rows + "</ul></section>";
  }

  function renderItem(item) {
    const kind = item.kind || "unchanged";
    const kindClass = kind === "fixed" ? "resolved" : kind;
    const status = item.status || {};
    const support = item.support || {};
    const compliance = item.compliance || {};
    const oldStatus = fmt(status.old);
    const newStatus = fmt(status.new);
    const statusLine = oldStatus === newStatus ? "" :
      '<span class="diff-status mono-sm">' + esc(oldStatus) + ' <span aria-hidden="true">\u2192</span> ' + esc(newStatus) + "</span>";
    const fields = [
      fieldRow("\u72b6\u6001", status.old, status.new),
      fieldRow("\u652f\u6301\u5ea6", support.old, support.new),
      fieldRow("\u5408\u89c4\u5206", compliance.old, compliance.new),
    ].join("");
    const body = (fields ? '<dl class="diff-fields">' + fields + "</dl>" : "") +
      issueGroup("\u5df2\u89e3\u51b3\u7684\u65e7\u95ee\u9898", "resolved", item.fixed) +
      issueGroup("\u65b0\u589e\u95ee\u9898", "new", item.new) +
      issueGroup("\u4ecd\u5b58\u5728\u7684\u95ee\u9898", "still", item.still);
    return '<details class="diff-item diff-kind-' + esc(kindClass) + '">' +
      '<summary class="diff-item-head">' +
        '<span class="diff-kind ' + esc(kindClass) + '">' + esc(KIND[kind] || KIND.unchanged) + "</span>" +
        '<b class="diff-title">' + esc(item.title || ("#" + item.index)) + "</b>" +
        statusLine +
      "</summary>" +
      '<div class="diff-item-body">' + (body || '<p class="diff-note">\u8fd9\u6761\u6ca1\u6709\u5b57\u6bb5\u7ea7\u5dee\u5f02\u3002</p>') + "</div>" +
      "</details>";
  }

  function openDiffPane() {
    if (window.__openChecks) window.__openChecks("diff");
  }

  function showError(message) {
    result.innerHTML = '<div class="diff-empty diff-error" role="alert">' +
      "<b>\u5bf9\u6bd4\u5931\u8d25</b><p>" + esc(message) + "</p>" +
      '<p class="diff-note">\u4e0b\u4e00\u6b65\uff1a\u786e\u8ba4\u65e7\u62a5\u544a\u4ecd\u5b58\u5728\u4e14\u53ef\u8bfb\u53d6\uff1b\u5982\u679c\u521a\u91cd\u65b0\u5206\u6790\uff0c\u8bf7\u5237\u65b0\u9875\u9762\u540e\u91cd\u8bd5\u3002</p></div>';
    openDiffPane();
  }

  function render(d) {
    const s = d.summary || {};
    const allItems = Array.isArray(d.items) ? d.items : [];
    const items = allItems.filter(function (item) { return (item.kind || "unchanged") !== "unchanged"; });
    if (!items.length) {
      result.innerHTML = '<div class="diff-empty" role="status">' +
        "<b>\u4e24\u4efd\u62a5\u544a\u6ca1\u6709\u53ef\u89c1\u5dee\u5f02</b>" +
        "<p>\u72b6\u6001\u3001\u652f\u6301\u5ea6\u3001\u5408\u89c4\u5206\u4e0e\u95ee\u9898\u5217\u8868\u90fd\u76f8\u540c\u3002</p>" +
        '<p class="diff-note">\u5dee\u5f02\u53ea\u6bd4\u8f83\u5df2\u4fdd\u5b58\u7684\u62a5\u544a\u5b57\u6bb5\uff0c\u4e0d\u4f1a\u91cd\u65b0\u8054\u7f51\u6838\u9a8c\uff1b\u5982\u679c\u521a\u4fee\u6539\u4e86\u5f15\u6587\uff0c\u8bf7\u5728\u5de5\u4f5c\u53f0\u91cd\u65b0\u5206\u6790\u751f\u6210\u65b0\u62a5\u544a\u540e\u518d\u5bf9\u6bd4\u3002</p></div>';
      openDiffPane();
      return;
    }
    const resolved = count(s.resolved != null ? s.resolved : s.fixed);
    const still = count(s.still);
    const added = count(s.new);
    const statusChanged = count(s.status_changed);
    const supportChanged = count(s.support_changed);
    let html = '<div class="diff-summary" role="status">' +
      '<span class="diff-chip diff-chip-resolved">\u5df2\u89e3\u51b3 <b>' + resolved + "</b></span>" +
      '<span class="diff-chip diff-chip-still">\u4ecd\u5b58\u5728 <b>' + still + "</b></span>" +
      '<span class="diff-chip diff-chip-new">\u65b0\u589e <b>' + added + "</b></span>" +
      '<span class="diff-chip">\u72b6\u6001\u53d8\u5316 <b>' + statusChanged + "</b></span>" +
      '<span class="diff-chip">\u652f\u6301\u5ea6\u53d8\u5316 <b>' + supportChanged + "</b></span>" +
      "</div>";
    html += '<div class="diff-meta mono-sm">\u65e7\u62a5\u544a ' + count(s.old_total) + " \u6761 \u00b7 \u65b0\u62a5\u544a " +
      count(s.new_total) + " \u6761 \u00b7 \u672c\u6b21\u53ef\u89c1\u53d8\u5316 " + count(s.changed != null ? s.changed : items.length) + " \u6761</div>";
    if (d.note) html += '<p class="diff-note">' + esc(d.note) + "</p>";
    html += '<p class="diff-keyhint">\u7528 Tab \u9009\u62e9\u5dee\u5f02\u6761\u76ee\uff0cEnter \u5c55\u5f00\uff1bEsc \u5173\u95ed\u68c0\u67e5\u660e\u7ec6\u3002</p>';
    html += '<div class="diff-items">' + items.map(renderItem).join("") + "</div>";
    result.innerHTML = html;
    openDiffPane();
    const first = result.querySelector(".diff-item summary");
    if (first) {
      try {
        first.focus({ preventScroll: true });
      } catch (err) {
        first.focus();
      }
    }
  }

  btn.addEventListener("click", async function () {
    picker.classList.toggle("hidden");
    if (picker.classList.contains("hidden")) return;
    select.innerHTML = '<option value="">\u52a0\u8f7d\u4e2d\u2026</option>';
    runBtn.disabled = true;
    try {
      const res = await fetch("/api/jobs?limit=40");
      const data = await res.json();
      const jobs = (data.jobs || []).filter(function (j) { return j.has_report && j.id !== currentJobId; });
      if (!jobs.length) {
        select.innerHTML = '<option value="">\u6ca1\u6709\u5176\u4ed6\u5df2\u5b8c\u6210\u7684\u62a5\u544a</option>';
        return;
      }
      select.innerHTML = jobs.map(function (j) {
        return '<option value="' + escAttr(j.id) + '">' + esc((j.name || j.id) + " \u00b7 " + (j.created_at || "")) + "</option>";
      }).join("");
      runBtn.disabled = false;
    } catch (e) {
      select.innerHTML = '<option value="">\u52a0\u8f7d\u5931\u8d25\uff0c\u8bf7\u91cd\u8bd5</option>';
    }
  });

  runBtn.addEventListener("click", async function () {
    const against = select.value;
    if (!against) {
      showError("\u8bf7\u5148\u9009\u62e9\u4e00\u4efd\u65e7\u62a5\u544a\u3002");
      return;
    }
    const label = runBtn.textContent;
    runBtn.disabled = true;
    runBtn.textContent = "\u5bf9\u6bd4\u4e2d\u2026";
    result.setAttribute("aria-busy", "true");
    result.innerHTML = '<div class="diff-empty" role="status">\u6b63\u5728\u5bf9\u6bd4\u2026</div>';
    openDiffPane();
    try {
      const res = await fetch("/api/report/" + encodeURIComponent(currentJobId) + "/diff?against=" + encodeURIComponent(against));
      if (!res.ok) {
        const err = await res.json().catch(function () { return {}; });
        throw new Error(err.detail || res.status);
      }
      render(await res.json());
    } catch (e) {
      showError(e && e.message ? e.message : "\u672a\u77e5\u9519\u8bef");
    } finally {
      runBtn.disabled = false;
      runBtn.textContent = label;
      result.removeAttribute("aria-busy");
    }
  });
})();

/* 修复闭环：预览 -> 应用 -> 30 分钟内撤销 */
(function () {
  var root = document.getElementById("report-root");
  if (!root) return;
  var jobId = root.getAttribute("data-job-id");
  if (!jobId) return;
  var btnAll = document.getElementById("btn-repair-all");
  var btnSelected = document.getElementById("btn-repair-selected");
  var selectedCount = document.getElementById("repair-selected-count");
  var btnVerify = document.getElementById("btn-repair-verify");
  var verifyPanel = document.getElementById("repair-verify");
  var btnUndo = document.getElementById("btn-undo-repair");
  var countdown = document.getElementById("repair-countdown");
  var modal = document.getElementById("repair-modal");
  var listEl = document.getElementById("repair-list");
  var meta = document.getElementById("repair-meta");
  var note = document.getElementById("repair-note");
  var applyBtn = document.getElementById("repair-apply");
  var closeBtn = document.getElementById("repair-close");
  var cancelBtn = document.getElementById("repair-cancel");
  var currentPatch = null;
  var clock = null;

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }

  function api(path, options) {
    return fetch("/api/report/" + encodeURIComponent(jobId) + path, options).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) {
          var detail = data && data.detail;
          var message = detail && detail.message ? detail.message : (typeof detail === "string" ? detail : "请求失败（" + res.status + "）");
          throw new Error(message);
        }
        return data;
      });
    });
  }

  function selectedPositions() {
    return Array.prototype.slice.call(document.querySelectorAll("#ref-list .ref-select:checked"))
      .map(function (el) { return Number(el.getAttribute("data-index")); })
      .filter(function (n) { return n > 0; });
  }

  function refreshSelection() {
    var n = selectedPositions().length;
    if (selectedCount) selectedCount.textContent = String(n);
    if (btnSelected) btnSelected.disabled = n === 0;
  }

  function renderVerify(data) {
    if (!verifyPanel) return;
    var entries = data.entries_with_missing || [];
    var cls = entries.length ? "warn-panel" : "ok-panel";
    var body = entries.length
      ? '<ul class="repair-verify-list">' + entries.map(function (e) {
          return "<li>[" + e.index + "] 仍缺：" + esc((e.missing || []).join("、")) + "</li>";
        }).join("") + "</ul>"
      : '<p class="mono-sm">已修条目没有再发现缺字段。</p>';
    verifyPanel.className = "panel " + cls;
    verifyPanel.innerHTML = '<div class="section-head"><h3>修复后复检</h3><span class="hint">' +
      esc(data.message || "") + '</span></div>' +
      '<div class="mono-sm">已修 ' + (data.fixed || 0) + ' / ' + (data.total || 0) +
      ' 条 · 未修 ' + (data.unfixed || 0) + ' 条 · 复检缺字段 ' + (data.missing_total || 0) + ' 项</div>' + body;
    verifyPanel.hidden = false;
  }

  function tick() {
    if (!btnUndo || btnUndo.hidden) return;
    var expires = btnUndo.getAttribute("data-expires");
    if (!expires) return;
    var left = new Date(expires).getTime() - Date.now();
    if (!(left > 0)) {
      if (clock) clearInterval(clock);
      clock = null;
      btnUndo.hidden = true;
      return;
    }
    var total = Math.ceil(left / 1000);
    var m = Math.floor(total / 60);
    var s = total % 60;
    if (countdown) countdown.textContent = "（" + m + ":" + (s < 10 ? "0" : "") + s + "）";
  }

  function applyState(state) {
    if (btnAll) {
      btnAll.hidden = !(state.unfixed > 0);
      btnAll.textContent = "一键修复全部";
    }
    if (btnVerify) btnVerify.hidden = !(state.fixed > 0);
    refreshSelection();
    var undo = state.undo || {};
    if (btnUndo) {
      btnUndo.hidden = !undo.available;
      if (undo.available) {
        btnUndo.setAttribute("data-expires", undo.expires_at || "");
        btnUndo.setAttribute("data-patch-id", undo.patch_id || "");
        tick();
        if (!clock) clock = setInterval(tick, 1000);
      } else if (clock) {
        clearInterval(clock);
        clock = null;
      }
    }
  }

  function loadState() {
    return api("/repair/state").then(applyState).catch(function () {});
  }

  function diffHtml(entries) {
    return (entries || []).map(function (seg) {
      if (seg.op === "equal") return esc(seg.after || seg.before || "");
      var out = "";
      if (seg.before) out += "<del>" + esc(seg.before) + "</del>";
      if (seg.after) out += "<ins>" + esc(seg.after) + "</ins>";
      return out;
    }).join("");
  }

  function renderPreview(data) {
    currentPatch = data;
    var summary = data.summary || {};
    if (meta) {
      meta.textContent = "共 " + (summary.total || 0) + " 条 · 可修 " + (summary.to_apply || 0) +
        " 条 · 已修 " + (data.state && data.state.fixed || 0) + " 条";
    }
    if (listEl) {
      listEl.innerHTML = (data.entries || []).map(function (entry) {
        var tags = (entry.fixes || []).map(function (f) { return "<span>" + esc(f) + "</span>"; }).join("");
        (entry.missing || []).forEach(function (m) { tags += '<span style="color:#a3423c">缺：' + esc(m) + "</span>"; });
        var suggestions = (entry.suggestions || []).slice(0, 4).map(function (s) {
          return '<li><b>' + esc(s.field || "") + '</b>：' + esc(s.action || "") + '</li>';
        }).join("");
        if (suggestions) suggestions = '<div class="repair-suggestions"><div class="repair-suggestions-head">修复建议</div><ul>' + suggestions + '</ul></div>';
        var unchanged = !entry.changed || entry.already_fixed;
        return '<div class="repair-item' + (unchanged ? " unchanged" : "") + '">' +
          '<div class="repair-item-head"><b>[' + (entry.index || "") + "]</b>" +
          '<span>' + (entry.already_fixed ? "已修复" : (entry.changed ? "将修复" : "无需修改")) + "</span></div>" +
          '<div class="repair-diff">' + (entry.changed ? diffHtml(entry.diff) : esc(entry.before || "")) + "</div>" +
          (tags ? '<div class="repair-item-tags">' + tags + "</div>" : "") +
          suggestions +
          "</div>";
      }).join("");
    }
    var toApply = (summary.to_apply || 0);
    if (applyBtn) {
      applyBtn.disabled = toApply === 0;
      applyBtn.textContent = toApply ? "应用修复（" + toApply + " 条）" : "没有可修复条目";
    }
    if (note) note.textContent = toApply ? "应用后报告页会刷新，可撤销" : "所有选中条目都无需修改";
  }

  function openPreview(indexes) {
    var query = indexes && indexes.length ? "?indexes=" + indexes.join(",") : "";
    return api("/repair/preview" + query).then(function (data) {
      renderPreview(data);
      if (modal) {
        modal.hidden = false;
        document.body.classList.add("repair-open");
      }
    }).catch(function (err) {
      alert(err.message || "无法生成修复预览");
    });
  }

  function closePreview() {
    if (modal) modal.hidden = true;
    document.body.classList.remove("repair-open");
    currentPatch = null;
  }

  if (btnAll) btnAll.addEventListener("click", function () { openPreview(null); });
  if (btnSelected) btnSelected.addEventListener("click", function () {
    var indexes = selectedPositions();
    if (indexes.length) openPreview(indexes);
  });
  if (btnVerify) btnVerify.addEventListener("click", function () {
    btnVerify.disabled = true;
    api("/repair/verify").then(renderVerify).catch(function (err) {
      if (verifyPanel) {
        verifyPanel.hidden = false;
        verifyPanel.className = "panel warn-panel";
        verifyPanel.textContent = err.message || "复检失败";
      }
    }).then(function () { btnVerify.disabled = false; });
  });
  document.addEventListener("change", function (e) {
    if (e.target && e.target.classList && e.target.classList.contains("ref-select")) {
      setTimeout(refreshSelection, 0);
    }
  });
  refreshSelection();
  if (closeBtn) closeBtn.addEventListener("click", closePreview);
  if (cancelBtn) cancelBtn.addEventListener("click", closePreview);
  if (modal) {
    modal.addEventListener("click", function (event) {
      if (event.target && event.target.getAttribute("data-repair-close")) closePreview();
    });
  }
  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && modal && !modal.hidden) closePreview();
  });
  if (applyBtn) {
    applyBtn.addEventListener("click", function () {
      if (!currentPatch) return;
      applyBtn.disabled = true;
      var body = { patch_id: currentPatch.patch_id };
      if (currentPatch.indexes && currentPatch.indexes.length) body.indexes = currentPatch.indexes;
      api("/repair/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }).then(function (result) {
        closePreview();
        if (result.applied > 0) {
          window.location.reload();
        } else {
          loadState();
        }
      }).catch(function (err) {
        applyBtn.disabled = false;
        alert(err.message || "应用修复失败");
      });
    });
  }
  if (btnUndo) {
    btnUndo.addEventListener("click", function () {
      var patchId = btnUndo.getAttribute("data-patch-id") || "";
      api("/repair/undo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patchId ? { patch_id: patchId } : {}),
      }).then(function () {
        window.location.reload();
      }).catch(function (err) {
        alert(err.message || "撤销失败");
        loadState();
      });
    });
  }
  document.addEventListener("click", function (event) {
    var target = event.target && event.target.closest ? event.target.closest("[data-repair-index]") : null;
    if (!target) return;
    event.preventDefault();
    openPreview([Number(target.getAttribute("data-repair-index"))]);
  });
  loadState();
})();
