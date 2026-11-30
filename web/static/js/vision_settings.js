(function(){
  "use strict";
  var $=function(id){return document.getElementById("vision-"+id);};
  var savedEnabled=false;
  async function request(url,options){
    var response=await fetch(url,options),data=await response.json();
    if(!response.ok||data.ok===false)throw new Error(data.detail||data.error||"操作失败");
    return data;
  }
  async function load(){
    var data=await request("/api/models/vision");
    $("base").value=data.base_url||"http://127.0.0.1:18099/v1";
    $("model").value=data.model||"qwen3-vl-8b";
    $("timeout").value=data.timeout||120;
    savedEnabled=!!data.enabled;
    $("state").textContent=data.configured?"视觉接口已配置 · 请测试实际图片调用":"视觉模型未启用";
    var metric=document.querySelector('[data-status-label="图表核验"]');
    if(metric){metric.querySelector("b").textContent=data.configured?data.model:"未启用";metric.querySelector(".pill").className="pill "+(data.configured?"ok":"warn");}
  }
  async function action(kind){
    if(!$("connection-form").reportValidity())return;
    var controls=Array.from($("connection-form").querySelectorAll("button"));
    controls.forEach(function(button){button.disabled=true;});
    $("result").textContent=kind==="test"?"正在发送演示图并核对结论，首次请求可能需要加载模型…":"正在保存视觉配置…";
    try{
      var payload={base_url:$("base").value.trim(),model:$("model").value.trim(),api_key:kind==="clear"?"":$("key").value,timeout:Number($("timeout").value),enabled:kind==="disable"?false:kind==="clear"?savedEnabled:true,clear_key:kind==="clear"};
      var data=await request(kind==="test"?"/api/models/vision/test":"/api/models/vision",{method:kind==="test"?"POST":"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
      if(kind==="test"){
        var labels={supported:"支持",contradicted:"矛盾",insufficient:"证据不足"};
        $("result").textContent="图片调用成功 · "+data.latency_ms+" ms · 测试结论："+(labels[data.verdict]||data.verdict)+"。本次输入尚未保存。";
      }else{
        $("key").value="";await load();
        $("result").textContent=kind==="disable"?"已停用视觉模型。":kind==="clear"?"已清除视觉密钥。":"视觉配置已保存并启用，图表核验立即生效，重启后保留。";
      }
    }catch(error){$("result").textContent=error.message;}
    finally{controls.forEach(function(button){button.disabled=false;});}
  }
  $("connection-form").addEventListener("submit",function(event){event.preventDefault();action("save");});
  $("test").onclick=function(){action("test");};
  $("disable").onclick=function(){action("disable");};
  $("clear").onclick=function(){action("clear");};
  $("preset").onclick=function(){$("base").value="http://127.0.0.1:18099/v1";$("model").value="qwen3-vl-8b";$("timeout").value=120;$("key").value="";$("result").textContent="已填入 SSH 转发配置，测试后点击保存并启用。";};
  load().catch(function(error){$("state").textContent=error.message;});
})();
