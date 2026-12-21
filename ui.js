// Presentation only: lazy muted loops + the hero prompt bar.
// A video slot keeps its poster until the file actually exists, so a
// missing mp4 never breaks the layout.
(function(){
"use strict";
var reduced=matchMedia("(prefers-reduced-motion: reduce)").matches;
function arm(v){
  if(v.dataset.armed||!v.dataset.src)return; v.dataset.armed="1";
  fetch(v.dataset.src,{method:"HEAD"}).then(function(r){
    if(!r.ok)return; v.src=v.dataset.src; if(!reduced)v.play().catch(function(){});
  }).catch(function(){});
}
var io="IntersectionObserver" in window?new IntersectionObserver(function(es){
  es.forEach(function(e){var v=e.target;
    if(e.isIntersecting){arm(v); if(v.src&&!reduced)v.play().catch(function(){});}
    else if(v.src)v.pause();});
},{rootMargin:"200px"}):null;
document.querySelectorAll("video[data-src]").forEach(function(v){io?io.observe(v):arm(v);});
// Hero bar: real input, carried into the workbench where the price is.
var bar=document.getElementById("heroPrompt"),go=document.getElementById("heroGo"),main=document.getElementById("prompt");
if(bar&&go&&main){
  var submit=function(){
    var t=bar.value.trim();
    if(t){main.value=t; main.dispatchEvent(new Event("input",{bubbles:true}));}
    document.getElementById("workbench").scrollIntoView({behavior:reduced?"auto":"smooth"});
    if(window.track)window.track("calculator_use",{source:"hero-bar",chars:t.length});
  };
  go.addEventListener("click",submit);
  bar.addEventListener("keydown",function(e){if(e.key==="Enter"&&(e.metaKey||e.ctrlKey))submit();});
}
})();
