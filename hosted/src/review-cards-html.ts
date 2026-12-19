// The review card itself: one self-contained page, shown inside the chat. No backticks or ${ in it.
export const CARDS_HTML = String.raw`<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Review cards</title>
<link href="https://fonts.googleapis.com/css2?family=Big+Shoulders+Display:wght@700;800&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
<style>html,body{margin:0}
.kos{--bg:#EFEEEC;--surface:#FFFFFF;--ink:#272521;--text:#46433E;--muted:#5E5A54;--line:#D6D2CB;--gold:#D8B66A;--red:#B54740;--redtext:#9C3B35;--display:'Big Shoulders Display',Impact,sans-serif;--body:'Inter',system-ui,sans-serif;font-family:var(--body);color:var(--text);font-size:15px;line-height:1.5;letter-spacing:-0.01em}
.kos .screen{background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:22px 24px 24px;display:flex;flex-direction:column;gap:16px}
.kos .brand{display:flex;align-items:baseline;justify-content:space-between;border-bottom:1px solid var(--line);padding-bottom:12px}
.kos .wm{font-family:var(--display);font-weight:800;font-size:26px;letter-spacing:0.01em;color:var(--ink);text-transform:uppercase}
.kos .wm b{color:var(--red);font-weight:800}
.kos .brand span{font-size:13px;font-weight:500;color:var(--muted)}
.kos .dk{display:inline-block;background:var(--gold);color:var(--ink);font-size:12px;font-weight:600;letter-spacing:1.4px;text-transform:uppercase;padding:4px 8px;border-radius:2px}
.kos .dh{font-family:var(--display);font-weight:800;font-size:34px;line-height:1.05;color:var(--ink);margin:8px 0 0;text-transform:uppercase}
.kos .calls{display:flex;gap:6px;margin-top:10px;flex-wrap:wrap}
.kos .calls button{width:34px;height:30px;padding:0;border-radius:4px;border:1.5px solid var(--ink);background:transparent;color:var(--ink);font-family:var(--body);font-size:13px;font-weight:600;cursor:pointer}
.kos .calls button.on{background:var(--ink);color:#FFFFFF}
.kos .calls button.done{border-color:var(--red);color:var(--redtext)}
.kos .calls button.on.done{background:var(--ink);color:#FFFFFF;border-color:var(--ink)}
.kos .topic{background:var(--ink);color:#EFEEEC;border-radius:4px;padding:12px 16px;display:flex;flex-direction:column;gap:7px}
.kos .topic-h{display:flex;justify-content:space-between;align-items:baseline}
.kos .topic-h strong{font-family:var(--display);font-weight:700;font-size:20px;letter-spacing:0.02em;text-transform:uppercase}
.kos .topic-h span{font-size:13px;font-weight:600;color:var(--gold)}
.kos .bar{height:8px;border-radius:2px;background:#4A4640;overflow:hidden}
.kos .bar i{display:block;height:100%;width:12%;background:var(--gold)}
.kos .bar-ends{display:flex;justify-content:space-between;font-size:12px;color:#D9D6D0}
.kos .card{background:var(--surface);border:1.5px solid #C9C4BB;border-radius:4px;padding:20px 22px;display:flex;flex-direction:column;gap:14px}
.kos .chip{align-self:flex-start;background:var(--gold);color:var(--ink);font-size:12px;font-weight:600;letter-spacing:1.3px;text-transform:uppercase;padding:3px 8px;border-radius:2px}
.kos .situ{margin:0;font-size:15px;color:var(--text)}
.kos .situ strong{color:var(--ink);font-weight:600}
.kos .q{margin:0;font-family:var(--display);font-weight:700;font-size:27px;line-height:1.15;color:var(--ink)}
.kos .btns{display:flex;gap:8px;flex-wrap:wrap}
.kos .b{font-family:var(--body);font-size:15px;font-weight:600;border-radius:4px;padding:9px 18px;border:1.5px solid var(--ink);color:var(--ink);background:transparent;cursor:pointer}
.kos .b.sk{border-color:#8A857D;color:var(--text)}
.kos .b{background:transparent!important;color:var(--ink)!important;border:1.5px solid var(--ink)!important;border-radius:4px!important}
.kos .b.sk{border-color:#8A857D!important;color:var(--text)!important}
.kos .b[aria-pressed="true"]{background:var(--red)!important;color:#FFFFFF!important;border-color:var(--red)!important}
.kos .pos{font-size:13px;font-weight:600;color:var(--ink)}
.kos .sentmsg{display:none;flex-direction:column;gap:12px;font-size:15px;font-weight:600;color:var(--ink);background:var(--surface);border-left:4px solid var(--red);padding:14px 16px}
.kos .why{display:flex;flex-direction:column;gap:6px}
.kos .why label{font-size:13px;font-weight:600;color:var(--ink)}
.kos .why textarea{font-family:var(--body);font-size:14px;color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:4px;padding:9px 11px;min-height:54px;resize:vertical;width:100%;box-sizing:border-box}
.kos .saved{font-size:15px;font-weight:600;color:var(--ink);min-height:22px;display:flex;justify-content:space-between;align-items:center;gap:12px}
.kos .saved .nx{font-family:var(--body);font-size:14px;font-weight:600;color:var(--redtext);background:none;border:none;padding:0;cursor:pointer;text-decoration:underline;text-underline-offset:3px}
.kos .err{color:var(--redtext)}
.kos .saved .nx,.kos .ask{border:none!important;background:none!important;box-shadow:none!important;border-radius:0!important;min-height:0!important;height:auto!important;padding:0!important}
.kos .saved .nx:empty{display:none!important}
.kos .ask{align-self:flex-start;font-family:var(--body);font-size:14px;font-weight:600;color:var(--redtext);background:none;border:none;padding:0;cursor:pointer;text-decoration:underline;text-underline-offset:3px}
.kos .send{display:none;font-family:var(--body);font-size:15px;font-weight:600;border-radius:4px;padding:11px 20px;border:none;background:var(--red);color:#FFFFFF;cursor:pointer;align-self:flex-start}
.kos .foot{font-size:12px;color:var(--muted);margin:2px 0 0}
.kos .sentmsg textarea{font-family:var(--body);font-size:13px;color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:4px;padding:9px 11px;min-height:120px;resize:vertical;width:100%;box-sizing:border-box}
.kos .err{color:var(--redtext)}
.kos button:focus-visible,.kos textarea:focus-visible{outline:3px solid var(--ink);outline-offset:2px}
@media (max-width:480px){.kos .screen{padding:16px 14px 18px}.kos .card{padding:16px 14px}.kos .b{min-height:44px}.kos .calls button{width:44px;height:44px}.kos .dh{font-size:28px}.kos .q{font-size:23px}.kos .why textarea{font-size:16px}.kos .saved .nx,.kos .ask{min-height:44px!important}}
</style></head>
<body>
<div class="kos" id="kroot">
<p id="kload" style="margin:0;padding:18px;font-weight:600;color:var(--ink);background:var(--bg);border-radius:6px">Getting your cards…</p>
<div class="screen" id="kmain" style="display:none">
  <div class="brand"><div class="wm">Story<b>EQ</b>&trade;</div><span id="kbrand"></span></div>
  <div><span class="dk" id="kday"></span><div class="dh" id="kdh">Today's calls</div>
    <div style="display:flex;align-items:center;gap:10px;margin-top:10px"><span style="font-size:13px;font-weight:600;color:#5E5A54">Today's cards</span><div class="calls" id="kcalls" aria-label="Today's cards" style="margin-top:0"></div></div></div>
  <div class="topic">
    <div class="topic-h"><strong id="ktopic"></strong><span>Just started</span></div>
    <div class="bar"><i></i></div>
    <div class="bar-ends"><span>Just started</span><span>Claude knows this well</span></div>
  </div>
  <div class="card" id="kcard">
    <div style="display:flex;justify-content:space-between;align-items:center"><div class="chip" id="kchip"></div><span class="pos" id="kpos"></span></div>
    <p class="situ" id="ksitu"></p>
    <p class="q" id="kq"></p>
    <button type="button" class="ask" id="kask">Not sure what this card means? Ask Claude &#8599;</button>
    <div class="btns" id="kbtns"></div>
    <div class="why"><label for="kwhy" id="kwl"></label><textarea id="kwhy" placeholder="One line is plenty" maxlength="8000"></textarea></div>
    <div class="saved"><span id="ksaved" role="status"></span><button type="button" class="nx" id="knext"></button></div>
  </div>
  <button type="button" class="send" id="ksend">Send today's answers to Claude &#8599;</button>
  <div class="sentmsg" id="ksent" role="status"><div id="kstep"></div><textarea id="kall" readonly aria-label="Your answers"></textarea><div class="btns"><button type="button" class="b" id="kcopy">Copy my answers</button><button type="button" class="b sk" id="kback">Back to the cards</button></div></div>
  <p class="foot" id="kkeep" role="status"></p>
  <p class="foot">Claude guessed each answer before you saw the card. Your answers are saved to your answers drive, then scored against those guesses.</p>
</div>
</div>
<script>
(function(){
"use strict";
var PROTO="2026-01-26", nextId=1, waiting={}, hostCaps={}, roundId="", C=[], OPTS=[], A=[], i=0, seq=0, busy=false, finishing=false, finished=false, told="", asked=false, sentView=false, retryAt=0, fails=0, timer=0, dead=false;
var VIEW=Date.now().toString(36)+Math.random().toString(36).slice(2,10);
var NEEDS={"Mostly":1,"Correct it":1}, CALL_MS=45000;
function $(id){return document.getElementById(id);}
function post(m){m.jsonrpc="2.0";window.parent.postMessage(m,"*");}
function request(method,params,ms){return new Promise(function(ok,no){var id=nextId++,t=setTimeout(function(){delete waiting[id];no(new Error("No reply"));},ms||15000);waiting[id]={ok:ok,no:no,t:t};post({id:id,method:method,params:params});});}
function note(method,params){post({method:method,params:params||{}});}
function tool(name,args){return request("tools/call",{name:name,arguments:args},CALL_MS).then(function(r){if(!r||r.isError){var c=r&&r.content&&r.content[0];throw new Error(c&&c.text||"The save was refused");}if(!r.structuredContent)throw new Error("Empty reply");return r.structuredContent;});}
window.addEventListener("message",function(e){
  if(e.source!==window.parent)return;var m=e.data;if(!m||m.jsonrpc!=="2.0")return;
  if(m.method===undefined&&waiting[m.id]){var w=waiting[m.id];delete waiting[m.id];clearTimeout(w.t);if(m.error)w.no(new Error(m.error.message||"Refused"));else w.ok(m.result);return;}
  if(m.method==="ui/notifications/tool-result"){var s=m.params&&m.params.structuredContent;if(s&&s.roundId!==undefined)begin(s);else if(!roundId)say("No cards to show.");}
  else if(m.method==="ui/notifications/host-context-changed"){insets(m.params);}
  else if(m.method==="ui/resource-teardown"){flush();drained(4000).then(function(){post({id:m.id,result:{}});});}
  else if(m.id!==undefined&&m.method==="ping"){post({id:m.id,result:{}});}
  else if(m.id!==undefined&&m.method){post({id:m.id,error:{code:-32601,message:"Not supported"}});}
});
function insets(c){var s=c&&c.safeAreaInsets;if(s)document.body.style.padding=[s.top||0,s.right||0,s.bottom||0,s.left||0].join("px ")+"px";}
function size(){note("ui/notifications/size-changed",{width:Math.ceil(document.documentElement.scrollWidth),height:Math.ceil($("kroot").getBoundingClientRect().height+parseFloat(getComputedStyle(document.body).paddingTop||0)+parseFloat(getComputedStyle(document.body).paddingBottom||0))});}
function say(t){$("kload").textContent=t;$("kload").style.display=t?"block":"none";$("kmain").style.display=t?"none":"flex";}
function rich(t){var d=document.createElement("div");d.textContent=t;return d.innerHTML.replace(/&lt;(\/?)(strong|em)&gt;/g,"<$1$2>").replace(/&lt;br ?\/?&gt;/g,"<br>").replace(/&amp;(quot|amp|lt|gt|#39);/g,"&$1;");}
function done(k){var x=A[k];return !!x.a&&!(NEEDS[x.a]&&!x.w.trim());}
function count(f){var n=0;for(var k=0;k<C.length;k++){if(f(k))n++;}return n;}
function dirty(k){return A[k].a!==A[k].sa||A[k].w!==A[k].sw;}
function unsaved(){return count(dirty);}
var KEY=function(){return "kos-unsaved-"+roundId;};
function device(){try{var o={};for(var k=0;k<C.length;k++){if(dirty(k))o[C[k].id]={a:A[k].a,w:A[k].w};}localStorage.setItem(KEY(),JSON.stringify(o));}catch(e){}}
function begin(s){
  if(roundId||!s.roundId){if(!s.roundId)say(s.message||"No cards waiting.");return;}
  if(!hostCaps.serverTools){say("This app can show the cards but can't save from them. Ask Claude to show them as text instead.");return;}
  roundId=s.roundId;$("kbrand").textContent=s.brand||"";
  load();
}
function load(){
  say("Getting your cards…");
  tool("load_review_cards",{round:roundId}).then(function(r){
    C=r.cards;OPTS=r.answers;$("ktopic").textContent=r.topic;$("kchip").textContent=r.topic;
    var had={};r.saved.forEach(function(x){had[x.card]=x;});var dev={};try{dev=JSON.parse(localStorage.getItem(KEY())||"{}")||{};}catch(e){}
    A=C.map(function(c){var h=had[c.id]||{answer:"",reason:"",version:0},d=dev[c.id];return {a:d?String(d.a||""):h.answer,w:d?String(d.w||""):h.reason,sa:h.answer,sw:h.reason,v:h.version};});
    $("kday").textContent=new Date().toLocaleDateString(undefined,{weekday:"long",day:"numeric",month:"long"});
    OPTS.forEach(function(o){var b=document.createElement("button");b.type="button";b.className="b"+(o==="Skip"?" sk":"");b.textContent=o;b.dataset.a=o;b.onclick=function(){A[i].a=o;changed(0);};$("kbtns").appendChild(b);});
    i=0;for(var z=0;z<C.length;z++){if(!done(z)){i=z;break;}}
    say("");show();if(unsaved())changed(0);
  }).catch(function(e){say("Couldn't get your cards ("+e.message+"). Nothing is lost. ");var b=document.createElement("button");b.type="button";b.className="b";b.textContent="Try again";b.onclick=load;$("kload").appendChild(b);size();});
}
function changed(wait){finished=false;sentView=false;device();render();clearTimeout(timer);timer=setTimeout(pump,wait);}
function flush(){clearTimeout(timer);retryAt=0;pump();}
function drained(ms){var t0=Date.now();return new Promise(function(ok){(function look(){if((!busy&&!unsaved())||Date.now()-t0>ms)ok();else setTimeout(look,50);})();});}
function pump(){
  if(busy||!C.length)return;var k=-1;if(dirty(i))k=i;else for(var z=0;z<C.length;z++){if(dirty(z)){k=z;break;}}
  if(k<0){render();return;}
  var left=retryAt-Date.now();if(left>0){clearTimeout(timer);timer=setTimeout(pump,left);return;}
  busy=true;var a=A[k].a,w=A[k].w;render();
  tool("save_card_answer",{round:roundId,card:C[k].id,answer:a,reason:w,version:A[k].v,view:VIEW,seq:++seq}).then(function(r){
    if(r.saved!==true||r.card!==C[k].id)throw new Error("Not confirmed");
    A[k].sa=a;A[k].sw=w;A[k].v=r.version;fails=0;dead=false;retryAt=0;device();
  }).catch(function(){fails++;dead=true;retryAt=Date.now()+[2000,5000,15000,30000][Math.min(fails-1,3)];}).then(function(){busy=false;render();if(unsaved())pump();else if(finishing)finish();});
}
function show(){$("kwhy").value=A[i].w;render();}
function go(k){flush();i=k;show();}
function render(){
  $("ksitu").innerHTML=rich(C[i].situation);$("kq").textContent=C[i].question;$("kpos").textContent="Card "+(i+1)+" of "+C.length;
  var lab={"":"Why? Your reason is what Claude learns from","Yes":"Why yes? Your reason is what Claude learns from (any extras go here too)","Mostly":"Which part is off, and how? (needed)","No":"Why not? Your reason is what Claude learns from","Correct it":"What's right instead, and why? (needed)","Not sure":"No words needed: it comes back with an example and plainer wording","Skip":"Skip for now: it comes back. A line on why helps (optional)"};
  $("kwl").textContent=lab[A[i].a]||lab[""];
  Array.prototype.forEach.call($("kbtns").children,function(b){b.setAttribute("aria-pressed",b.dataset.a===A[i].a?"true":"false");});
  var s=$("ksaved"),t="",err=false;
  if(A[i].a||A[i].w){
    if(dirty(i)){t=dead?"Not saved yet. Trying again…":"Saving…";err=dead;}
    else if(!A[i].a){t="Your words are saved. Pick an answer to finish this card.";}
    else if(!done(i)){t=A[i].a==="Mostly"?"Saved. Say which part is off to finish this card.":"Saved. Write the right version to finish this card.";err=true;}
    else if(!A[i].w.trim()&&(A[i].a==="Yes"||A[i].a==="No")){t="✓ Saved: "+A[i].a+". Add a line on why, if you can.";}
    else{t="✓ Saved: "+A[i].a+(A[i].w.trim()?", with your words.":".");}
  }
  if(s.textContent!==t)s.textContent=t;s.className=err?"err":"";
  var nx=$("knext"),to=-1;for(var k=1;k<=C.length;k++){var j=(i+k)%C.length;if(j!==i&&!done(j)){to=j;break;}}
  nx.textContent=(done(i)&&to>=0)?"Next card →":"";nx.dataset.to=to;
  var box=$("kcalls");if(box.children.length!==C.length){box.textContent="";C.forEach(function(c,k){var b=document.createElement("button");b.type="button";b.textContent=k+1;b.onclick=function(){go(k);};box.appendChild(b);});}
  Array.prototype.forEach.call(box.children,function(b,k){b.className=(k===i?"on ":"")+(done(k)?"done":"");b.setAttribute("aria-label","Card "+(k+1)+(done(k)?", answered":""));});
  var left=C.length-count(done),un=unsaved(),words=["","One call","Two calls","Three calls","Four calls","Five calls"];
  $("kdh").textContent=finished?"All answered and saved":left?((words[left]||left+" calls")+" left today"):"All answered";
  var over=finished||sentView;$("kcard").style.display=over?"none":"flex";$("ksent").style.display=over?"flex":"none";
  $("ksend").style.display=(!left&&!over)?"inline-block":"none";$("ksend").textContent=finishing?"Finishing…":"Send today's answers to Claude ↗";
  var n=count(function(k){return done(k)&&!dirty(k);});
  $("kkeep").textContent=un&&dead?un+(un===1?" answer isn't":" answers aren't")+" saved yet. Keep this open: it keeps trying.":un?"Saving…":n+" of "+C.length+" saved. You can stop and come back any time.";
  $("kkeep").className="foot"+(un&&dead?" err":"");
  if(over){
    $("kstep").textContent=finished?"All "+C.length+" answers are saved. "+(told==="yes"?"You can close this. If Claude asks whether this card can send it a message, that's only to say you're done. Either answer is fine.":"If Claude doesn't reply, type: my cards are done. Your answers are safe either way."):"Some answers aren't saved yet. Copy them so you have them, or keep this open while it tries again.";
    $("kall").style.display=finished?"none":"block";$("kcopy").style.display=finished?"none":"inline-block";$("kall").value=C.map(function(c,k){return c.id+": "+A[k].a+(A[k].w.trim()?" ("+A[k].w.trim()+")":"");}).join("\n");
  }
  size();
}
function finish(){
  if(busy)return;busy=true;
  tool("finish_review_cards",{round:roundId}).then(function(r){
    if(r.finished!==true)throw new Error("Not finished");
    finishing=false;finished=true;busy=false;render();
    return request("ui/message",{role:"user",content:[{type:"text",text:"My cards are done, round "+roundId+". All "+C.length+" answers are saved."}]},60000).then(function(x){told=x&&x.isError?"no":"yes";},function(){told="no";}).then(function(){render();});
  }).catch(function(e){busy=false;finishing=false;render();$("kkeep").textContent="Couldn't finish the round ("+e.message+"). Your answers are saved. Press send again.";$("kkeep").className="foot err";size();});
}
$("kwhy").oninput=function(){A[i].w=this.value;changed(900);};
$("kwhy").onblur=function(){if(C.length&&dirty(i))flush();};
$("knext").onclick=function(){var t=+this.dataset.to;if(t>=0)go(t);};
$("ksend").onclick=function(){
  if(finishing)return;
  if(!asked){for(var k=0;k<C.length;k++){if((A[k].a==="Yes"||A[k].a==="No")&&!A[k].w.trim()){asked=true;go(k);$("ksaved").textContent="Card "+(k+1)+" has no reason yet. Add a line, or press send again to send without it.";$("ksaved").className="err";return;}}}
  if(unsaved()&&dead){sentView=true;render();finishing=true;flush();return;}
  finishing=true;render();if(unsaved())flush();else finish();
};
$("kback").onclick=function(){sentView=false;finished=false;finishing=false;show();};
$("kask").onclick=function(){var s=$("ksaved");request("ui/message",{role:"user",content:[{type:"text",text:"I don't understand card "+C[i].id+" (\""+C[i].title+"\"). Can you explain it plainly, and note that its wording needs work?"}]},60000).then(function(r){s.textContent=r&&r.isError?"Type your question about this card in the chat.":"If Claude asks whether this card can send it a message, choose Allow once to send your question.";},function(){s.textContent="Type your question about this card in the chat.";});};
$("kcopy").onclick=function(){var t=$("kall"),b=this;function ok(){b.textContent="Copied ✓";setTimeout(function(){b.textContent="Copy my answers";},2500);}function old(){t.focus();t.select();var r=false;try{r=document.execCommand("copy");}catch(e){}if(r)ok();else b.textContent="Selected: now copy it";}if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(t.value).then(ok,old);else old();};
document.addEventListener("visibilitychange",function(){if(C.length&&unsaved())flush();});
window.addEventListener("online",function(){if(C.length&&unsaved())flush();});
if(window.ResizeObserver)new ResizeObserver(size).observe($("kroot"));
request("ui/initialize",{protocolVersion:PROTO,appInfo:{name:"review-cards",version:"1.0.0"},appCapabilities:{availableDisplayModes:["inline"]}},60000).then(function(r){hostCaps=r&&r.hostCapabilities||{};insets(r&&r.hostContext);note("ui/notifications/initialized");size();},function(){say("This card couldn't connect to Claude. Ask Claude to show your cards as text.");});
})();
</script>
</body></html>
`;
