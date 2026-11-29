(function () {
  "use strict";
  var evaluation=document.getElementById("evaluation"), chartLoading;
  function script(src) {
    return new Promise(function(resolve,reject){var node=document.createElement("script");node.src=src;node.onload=resolve;node.onerror=reject;document.body.appendChild(node);});
  }
  function charts() {
    if(!chartLoading) chartLoading=script("/static/vendor/echarts.min.js").then(function(){return script("/static/js/charts.js");}).then(function(){return script("/static/js/benchmark.js");}).catch(function(){document.getElementById("showcase-chart-status").textContent="图表暂未载入，评测表格和原始数据仍可查看。";});
    return chartLoading.then(function(){if(window.CGCharts)window.CGCharts.resize();});
  }
  document.querySelectorAll(".showcase-fold").forEach(function(fold){fold.addEventListener("toggle",function(){if(fold.open)fold.classList.add("in");});});
  if(evaluation)evaluation.addEventListener("toggle",function(){if(evaluation.open)charts();});
  function revealTarget(hash) {
    if(!hash)return;
    var target=document.getElementById(decodeURIComponent(hash.slice(1)));
    if(!target)return;
    if(target.matches("details"))target.open=true;
    var ancestor=target.closest("details");if(ancestor)ancestor.open=true;
    requestAnimationFrame(function(){target.scrollIntoView({block:"start"});});
  }
  document.querySelectorAll('a[href^="#"]').forEach(function(link){link.addEventListener("click",function(){revealTarget(link.hash);});});
  window.addEventListener("hashchange",function(){revealTarget(location.hash);});
  revealTarget(location.hash);
})();
