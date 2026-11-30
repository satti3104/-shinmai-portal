const $=id=>document.getElementById(id);
let feed=null,locationFix=null,busy=false;const loaded=new Set();
const status=m=>{$("busStatus").textContent=m;$("busHomeSummary").textContent=m;};
function csv(text){const rows=[];let row=[],field="",quoted=false;for(let i=0;i<text.length;i++){const c=text[i];if(c==='"'){if(quoted&&text[i+1]==='"'){field+='"';i++;}else quoted=!quoted;}else if(!quoted&&(c===","||c==="\n")){row.push(field);field="";if(c==="\n"){rows.push(row);row=[];}}else if(c!=="\r"||quoted)field+=c;}if(field||row.length){row.push(field);rows.push(row);}const keys=rows.shift()?.map(x=>x.replace(/^\uFEFF/,""))||[];return rows.filter(r=>r.length===keys.length).map(r=>Object.fromEntries(keys.map((k,i)=>[k,r[i]])));}
async function load(bytes,region="manual"){const {unzipSync,strFromU8}=await import("https://cdn.jsdelivr.net/npm/fflate@0.8.2/esm/browser.js");const files=unzipSync(new Uint8Array(bytes));const read=(name,required=true)=>{const key=Object.keys(files).find(k=>k.split("/").pop()===name+".txt");if(!key){if(required)throw Error(name+" 不足");return [];}return csv(strFromU8(files[key]));};const stops=read("stops").filter(x=>x.stop_lat&&x.stop_lon&&(!x.location_type||x.location_type==="0"));const trips=new Map(read("trips").map(x=>[x.trip_id,x]));const routes=new Map(read("routes").map(x=>[x.route_id,x]));const calendar=read("calendar",false),exceptions=read("calendar_dates",false);if(!calendar.length&&!exceptions.length)throw Error("運行日データ不足");const byStop=new Map();for(const x of read("stop_times")){if(x.pickup_type==="1"||!x.departure_time)continue;const t=trips.get(x.trip_id);if(!t)continue;const [h,m,sec]=x.departure_time.split(":").map(Number);if(!Number.isFinite(h+m+sec))continue;const a=byStop.get(x.stop_id)||[];a.push([h*3600+m*60+sec,t.service_id,t.route_id,x.stop_headsign||t.trip_headsign||"行先未取得"]);byStop.set(x.stop_id,a);}const prefix=region+":";
const incoming={stops:stops.map(x=>({...x,stop_id:prefix+x.stop_id,region})),routes:new Map([...routes].map(([k,v])=>[prefix+k,v])),calendar:calendar.map(x=>({...x,service_id:prefix+x.service_id})),exceptions:exceptions.map(x=>({...x,service_id:prefix+x.service_id})),byStop:new Map([...byStop].map(([k,v])=>[prefix+k,v.map(x=>[x[0],prefix+x[1],prefix+x[2],x[3]])]))};
if(!feed)feed={stops:[],routes:new Map(),calendar:[],exceptions:[],byStop:new Map()};
feed.stops=feed.stops.filter(x=>x.region!==region).concat(incoming.stops);
feed.calendar=feed.calendar.filter(x=>!x.service_id.startsWith(prefix)).concat(incoming.calendar);feed.exceptions=feed.exceptions.filter(x=>!x.service_id.startsWith(prefix)).concat(incoming.exceptions);
for(const map of [feed.routes,feed.byStop])for(const k of map.keys())if(k.startsWith(prefix))map.delete(k);
for(const [k,v] of incoming.routes)feed.routes.set(k,v);for(const [k,v] of incoming.byStop)feed.byStop.set(k,v);loaded.add(region);}
function dateInfo(offset=0){const now=new Date(Date.now()+9*3600000);now.setUTCDate(now.getUTCDate()+offset);return {date:now.toISOString().slice(0,10).replaceAll("-",""),day:["sunday","monday","tuesday","wednesday","thursday","friday","saturday"][now.getUTCDay()],sec:now.getUTCHours()*3600+now.getUTCMinutes()*60+now.getUTCSeconds()};}
function services(d){const a=new Set(feed.calendar.filter(x=>x.start_date<=d.date&&x.end_date>=d.date&&x[d.day]==="1").map(x=>x.service_id));for(const x of feed.exceptions)if(x.date===d.date){if(x.exception_type==="1")a.add(x.service_id);else if(x.exception_type==="2")a.delete(x.service_id);}return a;}
function distance(s){if(!locationFix)return Infinity;const a=(+s.stop_lat-locationFix.latitude)*Math.PI/180,b=(+s.stop_lon-locationFix.longitude)*Math.PI/180;const h=Math.sin(a/2)**2+Math.cos(locationFix.latitude*Math.PI/180)*Math.cos(+s.stop_lat*Math.PI/180)*Math.sin(b/2)**2;return 6371000*2*Math.asin(Math.min(1,Math.sqrt(h)));}
function node(tag,text,cls){const e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;return e;}
function publishBusMapStops(){
 if(!feed||!locationFix){window.dispatchEvent(new CustomEvent("auraBusMapStops",{detail:[]}));return;}
 const seen=new Set(),near=feed.stops.map(s=>({name:s.stop_name,lat:Number(s.stop_lat),lon:Number(s.stop_lon),distance:distance(s),operator:"bus"})).filter(s=>Number.isFinite(s.lat)&&Number.isFinite(s.lon)&&s.distance<=1000).sort((a,b)=>a.distance-b.distance).filter(s=>{if(seen.has(s.name))return false;seen.add(s.name);return true;}).slice(0,20);
 window.dispatchEvent(new CustomEvent("auraBusMapStops",{detail:near}));
}
function renderBusRadar(){
 const marker=$("auraBusMarker"),name=$("auraBusName"),detail=$("auraBusDistance");if(!marker||!name||!detail)return;
 marker.setAttribute("visibility","hidden");
 if(!feed||!locationFix){name.textContent="バス停：取得待ち";detail.textContent=!feed?"GTFS未取得":"GPS測位待ち";return;}
 let nearest=null,d=Infinity;
 for(const stop of feed.stops){const x=distance(stop);if(x<d){d=x;nearest=stop;}}
 if(!nearest||d>1000){name.textContent="バス停：範囲内なし";detail.textContent="取得済みデータ・半径1km";return;}
 const rad=Math.PI/180,p=locationFix.latitude*rad,q=Number(nearest.stop_lat)*rad,l=(Number(nearest.stop_lon)-locationFix.longitude)*rad;
 const a=Math.atan2(Math.sin(l)*Math.cos(q),Math.cos(p)*Math.sin(q)-Math.sin(p)*Math.cos(q)*Math.cos(l));
 const deg=(a/rad+360)%360,r=Math.min(62,d/1000*62),x=100+r*Math.sin(a),y=80-r*Math.cos(a);
 $("auraBusLine").setAttribute("x2",x);$("auraBusLine").setAttribute("y2",y);$("auraBusDot").setAttribute("transform","translate("+x+" "+y+")");
 marker.setAttribute("visibility","visible");name.textContent=nearest.stop_name+"（バス）";detail.textContent=["北","北東","東","南東","南","南西","西","北西"][Math.round(deg/45)%8]+" "+Math.round(deg)%360+"° / 約"+Math.round(d)+"m";
}
let busPageIndex=0,busPageAt=Date.now(),busPageKey="",busPageCount=1;
function groupStops(list){const groups=new Map();for(const s of list){const key=s.region+" / "+s.stop_name;const a=groups.get(key)||[];a.push(s);groups.set(key,a);}return groups;}
function departures(stops,now,days){const dep=[];for(const stop of stops)for(const x of feed.byStop.get(stop.stop_id)||[])for(const day of days){const left=x[0]+day.i*86400-now.sec;if(left>=0&&left<=10800&&day.s.has(x[1]))dep.push({left,x,stop});}dep.sort((a,b)=>a.left-b.left);const seen=new Set();return dep.filter(d=>{const k=[d.left,d.x[2],d.x[3],d.stop.stop_id].join("|");if(seen.has(k))return false;seen.add(k);return true;});}
function busRoute(d){const r=feed.routes.get(d.x[2]);return r?.route_short_name||r?.route_long_name||"系統未取得";}
function busRow(d,compact=false){const row=node("div","","busDep"),label=node("div","","bus-departure-label");const route=node("small",busRoute(d),"bus-route-label"),destination=node("b",d.x[3]||"行先未取得","bus-direction-label");label.title=busRoute(d)+" / "+destination.textContent;label.append(route,destination);if(!compact&&d.stop.platform_code)label.append(node("small",d.stop.platform_code+"番のりば","bus-platform-label"));const m=Math.floor(d.left/60),sec=d.left%60,value=node("strong",String(m).padStart(2,"0")+":"+String(sec).padStart(2,"0"));value.setAttribute("aria-label","発車まで "+m+"分"+sec+"秒");row.append(label,value);return row;}
function renderHomeBus(groups,now,days){
 const home=$("busHomeDepartures"),summary=$("busHomeSummary"),next=$("busHomeNextPage");if(!home||!next)return;
 const first=groups.entries().next().value;
 if(!first){home.replaceChildren();summary.textContent=locationFix?"半径1km以内に停留所なし":"GPS測位待ち";next.hidden=true;busPageKey="";return;}
 const [key,stops]=first,name=stops[0].stop_name;
 summary.textContent=name;summary.title=name+" / 約"+Math.round(stops[0].d)+"m";
 const seen=new Set(),items=departures(stops,now,days).filter(d=>{const k=d.x[2]+"|"+d.x[3];if(seen.has(k))return false;seen.add(k);return true;});
 if(!items.length){home.textContent="今後3時間の予定便なし／運行日要確認";next.hidden=true;return;}
 if(busPageKey!==key){busPageKey=key;busPageIndex=0;busPageAt=Date.now();}
 const probe=busRow(items[0],true);home.replaceChildren(probe);
 const h=probe.getBoundingClientRect().height||36,gap=parseFloat(getComputedStyle(home).rowGap)||3;
 const perPage=Math.max(1,Math.min(items.length,Math.floor(((home.clientHeight||h)+gap)/(h+gap))));
 busPageCount=Math.ceil(items.length/perPage);
 if(Date.now()-busPageAt>=8000&&busPageCount>1){busPageIndex=(busPageIndex+1)%busPageCount;busPageAt=Date.now();}
 busPageIndex%=busPageCount;
 next.hidden=busPageCount<=1;next.textContent="方面切替 "+(busPageIndex+1)+"/"+busPageCount;
 home.replaceChildren(...items.slice(busPageIndex*perPage,(busPageIndex+1)*perPage).map(d=>busRow(d,true)));
}
function render(){renderBusRadar();if(document.getElementById("mapPage").classList.contains("active"))publishBusMapStops();if(!feed)return;
 const all=feed.stops.map(s=>({...s,d:distance(s)})).sort((a,b)=>a.d-b.d);
 const nearby=groupStops(all.filter(s=>s.d<=1000)),now=dateInfo(),days=[-1,0,1].map(i=>({i,s:services(dateInfo(i))}));
 renderHomeBus(nearby,now,days);
 if(!document.getElementById("busPage").classList.contains("active"))return;
 const q=$("busSearch").value.trim(),groups=q?groupStops(all.filter(s=>s.stop_name.includes(q))):nearby;
 const box=$("busStops");box.replaceChildren();
 for(const [,stops] of [...groups].slice(0,12)){const card=node("article","","busStop");card.append(node("h3",stops[0].stop_name));card.append(node("small",stops[0].region==="nagoya"?"名古屋市バス":stops[0].region==="okazaki"?"岡崎市公開GTFS":"手動登録"));card.append(node("small",Number.isFinite(stops[0].d)?"約"+Math.round(stops[0].d)+"m":"距離未取得"));const unique=departures(stops,now,days);for(const d of unique.slice(0,12))card.append(busRow(d));if(!unique.length)card.append(node("p","今後3時間の予定便なし／運行日要確認"));box.append(card);}
 if(!groups.size)box.append(node("p",q?"該当停留所なし":locationFix?"半径1km以内に停留所なし":"GPS取得または停留所検索を実行"));
 $("busStatus").textContent="取得済："+[...loaded].map(x=>x==="nagoya"?"名古屋":x==="okazaki"?"岡崎":"手動").join("・")+" / "+groups.size+"停留所名 / 予定時刻";
}
$("busHomeNextPage").onclick=()=>{busPageIndex=(busPageIndex+1)%busPageCount;busPageAt=Date.now();render();};
async function gps(){try{locationFix=(await new Promise((ok,no)=>navigator.geolocation.getCurrentPosition(ok,no,{enableHighAccuracy:true,timeout:12000,maximumAge:30000}))).coords;}catch{locationFix=null;}render();}
async function fetchRegion(region,id){try{const r=await fetch("./bus-data/"+region+".zip",{signal:AbortSignal.timeout(25000)});if(!r.ok)throw Error("HTTP "+r.status);await load(await r.arrayBuffer(),region);}catch{const r=await fetch("https://data.bodik.jp/api/3/action/package_show?id="+id,{signal:AbortSignal.timeout(20000)});if(!r.ok)throw Error("公式データ取得不可");const j=await r.json();const f=j.result.resources.filter(x=>String(x.format).toUpperCase()==="ZIP").sort((a,b)=>String(b.name).localeCompare(String(a.name)))[0];if(!f)throw Error("ZIPなし");const z=await fetch(f.url,{signal:AbortSignal.timeout(30000)});if(!z.ok)throw Error("ZIP取得不可");await load(await z.arrayBuffer(),region);}}
async function start(){if(busy)return;busy=true;status("名古屋・岡崎の公式バスデータ取得中…");try{for(const [region,id] of [["nagoya","231002_7109030000_bus-gtfs-jp"],["okazaki","232025_gtfs"]])if(!loaded.has(region))try{await fetchRegion(region,id);}catch(e){console.warn(region,e);}if(feed)await gps();else status("自動取得不可：公式GTFS ZIPを読み込んでください");}finally{busy=false;}}
$("busRefresh").onclick=start;$("busSearch").oninput=render;$("busImport").onclick=()=>$("busFile").click();$("busFile").onchange=async()=>{const f=$("busFile").files[0];if(!f)return;try{status("ZIP読込中…");await load(await f.arrayBuffer());await gps();}catch(e){status("読込失敗："+e.message);}};window.addEventListener("auraBusOpen",start);window.addEventListener("auraPosition",e=>{if(e.detail?.coords){locationFix=e.detail.coords;render();}});window.addEventListener("auraPositionLost",()=>{locationFix=null;render();});setInterval(()=>{if(feed&&!document.hidden)render();},1000);start();
