(function () {
  "use strict";
  const $ = id => document.getElementById("pg-" + id);
  const canvas = $("canvas"), ctx = canvas.getContext("2d");
  let graph = null, nodes = [], edges = [], selected = "center", mode = "2d";
  let zoom = 1, panX = 0, panY = 0, yaw = 0.35, pitch = 0.2, dragging = null;
  let generation = 0, projected = [], width = 0, height = 0;
  const escape = value => String(value || "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  async function request(url, options) {
    const response = await fetch(url, options);
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || "请求失败");
    return data;
  }
  function reset() { zoom = 1; panX = panY = 0; yaw = 0.35; pitch = 0.2; draw(); }
  function rebuild() {
    if (!graph) return;
    const count = Number($("count").value), topK = Number($("links").value);
    const threshold = Number($("threshold").value) / 100;
    const centerScores = new Map(graph.edges.filter(e => e.kind === "citation").map(e => [e.target, e.weight]));
    const ranked = graph.nodes.slice(1).map(n => ({...n, score: centerScores.get(n.id) || 0}));
    ranked.sort((a,b) => b.score - a.score);
    nodes = [{...graph.nodes[0], score:1}, ...ranked.slice(0,count)];
    const ids = new Set(nodes.map(n=>n.id));
    edges = graph.edges.filter(e => e.kind === "citation" && ids.has(e.target));
    const related = graph.edges.filter(e => e.kind === "similarity" && e.weight >= threshold && ids.has(e.source) && ids.has(e.target));
    const kept = new Map();
    nodes.slice(1).forEach(n => related.filter(e => e.source === n.id || e.target === n.id)
      .sort((a,b)=>b.weight-a.weight).slice(0,topK).forEach(e=>kept.set(e.source+":"+e.target,e)));
    edges.push(...kept.values());
    nodes.forEach((n,i) => {
      if (!i) { n.x = n.y = n.z = 0; return; }
      const angle = i * 2.399963, radius = 42 * Math.sqrt(i);
      n.x = Math.cos(angle)*radius; n.y = Math.sin(angle)*radius;
      n.z = Math.sin(i*1.7)*radius*0.65;
    });
    // Relax the layout using the displayed relations; keep the seed anchored.
    const indexed = new Map(nodes.map(n => [n.id, n]));
    for (let iteration = 0; iteration < 70; iteration++) {
      for (let i = 1; i < nodes.length; i++) {
        const a = nodes[i];
        for (let j = 0; j < i; j++) {
          const b = nodes[j], dx = a.x-b.x, dy = a.y-b.y;
          const distance = Math.max(20, Math.hypot(dx,dy));
          const force = Math.min(4, 650/(distance*distance));
          a.x += dx/distance*force; a.y += dy/distance*force;
          if (j) { b.x -= dx/distance*force; b.y -= dy/distance*force; }
        }
      }
      edges.forEach(e => {
        const a=indexed.get(e.source), b=indexed.get(e.target);
        const dx=b.x-a.x, dy=b.y-a.y, distance=Math.max(1,Math.hypot(dx,dy));
        const target=e.kind==="citation"?140:95;
        const force=(distance-target)*(e.kind==="citation"?.004:.025*e.weight);
        if (a.kind!=="center") { a.x+=dx/distance*force; a.y+=dy/distance*force; }
        b.x-=dx/distance*force; b.y-=dy/distance*force;
      });
    }
    if (!ids.has(selected)) selected = "center";
    $("status").textContent = nodes.length + " 个节点 · " + edges.length + " 条连线 · " + graph.notice;
    renderList(); detail(nodes.find(n=>n.id===selected)); draw();
  }
  function renderList() {
    const query = $("search").value.toLowerCase();
    $("list").innerHTML = "";
    nodes.filter(n=>[n.title, ...(n.authors||[]), n.year].join(" ").toLowerCase().includes(query)).forEach(n=>{
      const button = document.createElement("button");
      button.className = "pg-item" + (selected === n.id ? " selected" : "");
      button.innerHTML = escape(n.title) + "<small>" + escape((n.authors||[]).slice(0,3).join("、")) + "</small><small>" + escape(n.year || "年份待核对") + " · " +
        (n.kind === "center" ? "中心论文" : "与中心题名相关度 " + (n.score*100).toFixed(1)+"%") + "</small>";
      button.onclick = () => select(n.id); $("list").appendChild(button);
    });
  }
  function select(id) { selected = id; renderList(); detail(nodes.find(n=>n.id===id)); draw(); }
  function detail(n) {
    if (!n) return;
    const box = $("detail");
    box.innerHTML = "<small>"+(n.kind==="center"?"中心论文 · 上传原稿":"原稿参考文献 · "+escape(n.status))+"</small><h2>"+escape(n.title)+"</h2><p>"+
      escape((n.authors||[]).join("、"))+"</p><p>"+escape([n.year,n.venue,n.doi].filter(Boolean).join(" · "))+
      "</p><h3>摘要</h3><p id='pg-abstract'>"+escape(n.abstract || (n.kind==="center"?"当前报告没有保存中心论文摘要。":"该记录暂无公开摘要，可联网补充。"))+"</p>";
    if ((n.url || "").toLowerCase().startsWith("https://") || (n.url || "").toLowerCase().startsWith("http://")) {
      const a = document.createElement("a"); a.href=n.url; a.target="_blank"; a.rel="noopener noreferrer";a.textContent="打开论文来源 ↗";box.appendChild(a);
    }
    if (n.kind !== "center" && n.raw) {
      const original=document.createElement("details"), summary=document.createElement("summary"), text=document.createElement("p");
      summary.textContent="原始参考文献（供核对）";text.textContent=n.raw;original.append(summary,text);box.appendChild(original);
    }
    if (n.kind !== "center") {
      const query=document.createElement("input");query.type="text";query.className="pg-query";query.setAttribute("aria-label","联网检索题名，可手动修正");
      query.value=(!n.title_missing?n.title:n.parsed_title)||"";query.placeholder="输入或修正论文题名";box.appendChild(query);
      const feedback=document.createElement("div");box.appendChild(feedback);
      const button=document.createElement("button");button.className="btn";button.textContent="联网核对题名与摘要";box.appendChild(button);
      button.onclick=async()=>{
        button.disabled=true; button.textContent="查询中…";
        const job=$("jobs").value, id=n.id;
        try {
          const result=await request("/api/paper-graph/"+encodeURIComponent(job)+"/abstract/"+encodeURIComponent(id),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({title:query.value})});
          if (job!==$("jobs").value) return;
          if(selected!==id) return;
          if(result.node){
            const refreshed=await request("/api/paper-graph/"+encodeURIComponent(job));
            if(job!==$("jobs").value) return;
            graph=refreshed;
            rebuild();
            const message=document.createElement("p");message.textContent=result.message||"已从论文来源载入题名和摘要原文。";$("detail").appendChild(message);
          }else{
            feedback.textContent=result.message||"未找到可确认的论文记录";
            (result.candidates||[]).forEach(candidate=>{
              const choice=document.createElement("button");choice.className="btn";choice.textContent=candidate.title+" · "+(candidate.year||"年份未知")+"（点击按此题名重查）";
              choice.onclick=()=>{query.value=candidate.title;button.click();};feedback.appendChild(choice);
            });
            button.disabled=false;button.textContent="修改题名后重试";
          }
        } catch(e){button.textContent=e.message;button.disabled=false;}
      };
    }
    const note=document.createElement("p");note.innerHTML="<small>来源："+escape(n.source)+"。相关度为词项余弦相似度；连线不代表支持度判定。</small>";box.appendChild(note);
  }
  function draw() {
    ctx.clearRect(0,0,width,height);
    if (!nodes.length) return;
    const scale=Number($("spacing").value)/100;
    const styles=getComputedStyle(document.body), ink=styles.getPropertyValue("--ink").trim()||"#24384d";
    projected=nodes.map(n=>{
      let x=n.x,y=n.y,z=n.z;
      if(mode==="3d"){
        const xx=x*Math.cos(yaw)+z*Math.sin(yaw);z=-x*Math.sin(yaw)+z*Math.cos(yaw);x=xx;
        const yy=y*Math.cos(pitch)-z*Math.sin(pitch);z=y*Math.sin(pitch)+z*Math.cos(pitch);y=yy;
      }
      const depth=mode==="3d"?700/(700+z):1;
      return {...n,px:width/2+panX+x*scale*zoom*depth,py:height/2+panY+y*scale*zoom*depth,r:(n.kind==="center"?16:5+11*Math.sqrt(n.score))*Math.sqrt(zoom)*depth};
    });
    const positions=new Map(projected.map(n=>[n.id,n]));
    edges.forEach(e=>{
      const a=positions.get(e.source),b=positions.get(e.target);
      ctx.beginPath();ctx.moveTo(a.px,a.py);ctx.lineTo(b.px,b.py);
      ctx.setLineDash(e.kind==="similarity"?[3,5]:[]);
      ctx.strokeStyle=e.source===selected||e.target===selected?"rgba(30,150,157,.65)":"rgba(130,154,164,.23)";
      ctx.lineWidth=e.kind==="similarity"?0.5+e.weight*3:0.8;ctx.stroke();
    });ctx.setLineDash([]);
    projected.forEach(n=>{
      ctx.beginPath();ctx.arc(n.px,n.py,Math.max(2,n.r),0,Math.PI*2);
      ctx.fillStyle=n.kind==="center"?"#167d9b":n.id===selected?"#edb54b":"#74b4b1";ctx.fill();
      if(n.id===selected){ctx.strokeStyle="#f6c867";ctx.lineWidth=2;ctx.stroke();}
      ctx.fillStyle=ink;ctx.font=(n.kind==="center"?"bold 12px":"10px")+" sans-serif";
      if(nodes.length<=55 || n.id===selected || n.kind==="center")ctx.fillText(n.title.slice(0,30),n.px+n.r+5,n.py+4);
    });
  }
  new ResizeObserver(()=>{
    const rect=canvas.getBoundingClientRect(),dpr=window.devicePixelRatio||1;
    width=rect.width;height=rect.height;canvas.width=width*dpr;canvas.height=height*dpr;
    ctx.setTransform(dpr,0,0,dpr,0,0);draw();
  }).observe(canvas);
  canvas.addEventListener("pointerdown",e=>{dragging={x:e.clientX,y:e.clientY,moved:false};canvas.setPointerCapture(e.pointerId);});
  canvas.addEventListener("pointermove",e=>{
    if(!dragging)return;
    const dx=e.clientX-dragging.x,dy=e.clientY-dragging.y;
    if(Math.abs(dx)+Math.abs(dy)>2)dragging.moved=true;
    dragging.x=e.clientX;dragging.y=e.clientY;
    if(mode==="3d"){yaw+=dx*.006;pitch+=dy*.006;}else{panX+=dx;panY+=dy;} draw();
  });
  canvas.addEventListener("pointerup",e=>{
    if(dragging&&!dragging.moved){
      const rect=canvas.getBoundingClientRect(),x=e.clientX-rect.left,y=e.clientY-rect.top;
      const hit=projected.slice().reverse().find(n=>Math.hypot(n.px-x,n.py-y)<n.r+7);if(hit)select(hit.id);
    }dragging=null;
  });
  canvas.addEventListener("pointercancel",()=>{dragging=null;});
  canvas.addEventListener("wheel",e=>{e.preventDefault();zoom=Math.max(.2,Math.min(5,zoom*Math.exp(-e.deltaY*.001)));draw();},{passive:false});
  for(const id of ["count","links","spacing","threshold"])$(id).oninput=()=>{
    $(id+"-value").textContent=id==="spacing"?($(id).value/100).toFixed(1):$(id).value+(id==="threshold"?"%":"");
    rebuild();
  };
  for(const type of ["2d","3d"])$(type).onclick=()=>{
    mode=type;$("2d").setAttribute("aria-pressed",String(type==="2d"));$("3d").setAttribute("aria-pressed",String(type==="3d"));draw();
  };
  $("reset").onclick=reset;$("search").oninput=renderList;
  async function load(){
    const id=$("jobs").value, token=++generation;graph=null;nodes=[];edges=[];renderList();draw();
    $("back").href=id?"/report/"+encodeURIComponent(id):"/history";
    $("back").textContent=id?"返回分析报告":"返回报告列表";
    $("detail").textContent="正在读取报告…";
    if(!id){$("detail").textContent="选择一份已完成的报告";return;}
    $("status").textContent="正在构建图谱…";
    try{
      const result=await request("/api/paper-graph/"+encodeURIComponent(id));if(token!==generation)return;
      graph=result;$("count").max=Math.max(1,graph.nodes.length-1);$("count").value=Math.min(40,graph.nodes.length-1)||1;
      $("count-value").textContent=$("count").value;reset();rebuild();
      history.replaceState(null,"","/paper-graph?job="+encodeURIComponent(id));
    }catch(e){if(token===generation){$("status").textContent=e.message;$("detail").textContent="请在工作台完成分析后重试。";}}
  }
  $("jobs").onchange=load;
  request("/api/jobs").then(data=>{
    const jobs=Array.isArray(data)?data:(data.jobs||[]);
    const names=jobs.map(j=>j.filename||j.name||"");
    jobs.filter(j=>j.status==="done"||j.status==="completed").forEach(j=>{
      const name=j.filename||j.name||"未命名论文";
      const option=document.createElement("option");option.value=j.id;option.textContent=name+(names.filter(n=>n===name).length>1?" · "+j.id.slice(-6):"");$("jobs").appendChild(option);
    });
    const initial=document.querySelector(".pg-layout").dataset.job;
    if(initial&&!Array.from($("jobs").options).some(o=>o.value===initial)){
      const option=document.createElement("option");option.value=initial;option.textContent="当前报告";$("jobs").appendChild(option);
    }
    if(initial){$("jobs").value=initial;load();}
  }).catch(e=>{$("status").textContent=e.message;});
})();
