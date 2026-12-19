import type { Candle, Point, PatternResult, Rule } from './types.js';
const fmt=(n:number)=>String(Number(n.toPrecision(6)));
const avg=(a:number[])=>a.reduce((s,v)=>s+v,0)/(a.length||1);
const near=(a:number,b:number,p:number)=>Math.abs(a-b)/Math.max(Math.abs(a),Math.abs(b),1e-12)<=p;
export function detectRule(c:Candle[],r:Rule):PatternResult[] {
 const n=c.length;if(n<Math.max(35,r.minBars??35))return [];
 const tr=c.map((x,i)=>Math.max(x.high-x.low,Math.abs(x.high-(c[i-1]?.close??x.close)),Math.abs(x.low-(c[i-1]?.close??x.close))));
 const atr=avg(tr.slice(-14));if(!Number.isFinite(atr)||atr<=0)return [];
 const hi:Point[]=[],lo:Point[]=[];
 for(let i=3;i<n-3;i++){const w=c.slice(i-3,i+4),x=c[i]!;if(w.every((z,j)=>j===3||x.high>z.high))hi.push({i,price:x.high});if(w.every((z,j)=>j===3||x.low<z.low))lo.push({i,price:x.low});}
 const result:PatternResult[]=[];const last=n-1, tol=r.tolerancePct??.03, minH=(r.minHeightAtr??2)*atr;
 const push=(bias:PatternResult['bias'],points:Point[],lines:Point[][],edge:number,fail:number)=>{
  const isUp=bias==='BULLISH',isDn=bias==='BEARISH';const closed=isUp?c[last]!.close>edge+atr*(r.breakoutAtr??.15):isDn?c[last]!.close<edge-atr*(r.breakoutAtr??.15):false;
  result.push({name:r.name,bias,status:closed?'CONFIRMED':'FORMING',lines,touches:points,confirm:`${isUp?'Close above':isDn?'Close below':'Close outside'} ${fmt(edge)}`,fail:`Close beyond invalidation ${fmt(fail)}`});
 };
 const extremes=(a:Point[],count:number,top:boolean)=>{
  const s=a.slice(-Math.max(count+3,count*2));if(s.length<count)return null;
  for(let j=s.length-count;j>=0;j--){const q=s.slice(j,j+count);if(q.length!==count)continue;let ok=true;for(let k=1;k<q.length;k++)if(q[k]!.i-q[k-1]!.i<(r.minBars??6))ok=false;if(!ok)continue;
   const mean=avg(q.map(x=>x.price));if(q.some(x=>!near(x.price,mean,tol)))continue;return q;
  }return null;
 };
 const line=(pts:Point[])=>{const x=avg(pts.map(p=>p.i)),y=avg(pts.map(p=>p.price));const den=pts.reduce((s,p)=>s+(p.i-x)**2,0);const m=den?pts.reduce((s,p)=>s+(p.i-x)*(p.price-y),0)/den:0;return {m,b:y-m*x,at:(i:number)=>y+m*(i-x)};};
 const boundaries=()=>{
  const a=hi.slice(-8),b=lo.slice(-8);if(a.length<3||b.length<3)return null;const u=line(a),d=line(b);const start=Math.max(a[0]!.i,b[0]!.i),end=last;if(end-start<18||end-start>(r.maxBars??160))return null;
  const width0=u.at(start)-d.at(start),width1=u.at(end)-d.at(end);if(width0<=atr||width1<=0)return null;
  const touches=(p:Point[],l:ReturnType<typeof line>)=>p.filter(x=>Math.abs(x.price-l.at(x.i))<=atr*.55);
  const ut=touches(a,u),dt=touches(b,d);if(ut.length<3||dt.length<3)return null;
  return {u,d,ut,dt,start,width0,width1,ratio:width1/width0};
 };
 const lastHigh=hi.at(-1),lastLow=lo.at(-1);
 switch(r.kind){
 case 'double-top':case 'double-bottom':case 'triple-top':case 'triple-bottom':{
  const top=r.kind.endsWith('top'),triple=r.kind.startsWith('triple'),s=top?hi:lo,q=extremes(s,triple?3:2,top);if(!q)return [];if(q.at(-1)!.i-q[0]!.i>(r.maxBars??160))return [];
  const between=top?lo.filter(x=>x.i>q[0]!.i&&x.i<q.at(-1)!.i):hi.filter(x=>x.i>q[0]!.i&&x.i<q.at(-1)!.i);if(between.length<(triple?2:1))return [];
  const neck=top?Math.min(...between.map(x=>x.price)):Math.max(...between.map(x=>x.price));const level=avg(q.map(x=>x.price));if(Math.abs(level-neck)<minH)return [];
  const points=[q[0]!,...between.slice(0,triple?2:1),...q.slice(1)];const endEdge=neck;push(top?'BEARISH':'BULLISH',points,top?[[q[0]!,q.at(-1)!],[between[0]!,between.at(-1)!]]:[[q[0]!,q.at(-1)!],[between[0]!,between.at(-1)!]],endEdge,level);return result;
 }
 case 'head-shoulders':case 'inverse-head-shoulders':{
  const top=r.kind==='head-shoulders',s=top?hi:lo,opp=top?lo:hi;if(s.length<3)return [];
  for(let j=Math.max(0,s.length-6);j<=s.length-3;j++){const [l,h,rr]=s.slice(j,j+3);if(!l||!h||!rr)continue;if(h.i-l.i<4||rr.i-h.i<4)continue;
   const shoulders=Math.abs(l.price-rr.price),prom=top?h.price-Math.max(l.price,rr.price):Math.min(l.price,rr.price)-h.price;if(prom<Math.max(atr*1.2,minH*.35)||!near(l.price,rr.price,tol))continue;
   const ns=opp.filter(x=>x.i>l.i&&x.i<rr.i);if(ns.length<2)continue;const neckline=avg([ns[0]!.price,ns.at(-1)!.price]);const points=[l,ns[0]!,h,ns.at(-1)!,rr];push(top?'BEARISH':'BULLISH',points,[[l,h,rr],[ns[0]!,ns.at(-1)!]],neckline,top?h.price:l.price);return result;
  }return [];
 }
 case 'ascending-triangle':case 'descending-triangle':case 'symmetrical-triangle':case 'rising-wedge':case 'falling-wedge':case 'ascending-channel':case 'descending-channel':case 'rectangle':case 'broadening':{
  const b=boundaries();if(!b)return [];const {u,d,ut,dt,start,width0,width1,ratio}=b;const flat=(m:number)=>Math.abs(m)*20<atr*.8;const up=u.m*20>atr*.8,down=u.m*20< -atr*.8,lowUp=d.m*20>atr*.8,lowDown=d.m*20< -atr*.8;let ok=false,bias:PatternResult['bias']='NEUTRAL';
  switch(r.kind){case 'ascending-triangle':ok=flat(u.m)&&lowUp&&ratio<.82;bias='BULLISH';break;case 'descending-triangle':ok=flat(d.m)&&down&&ratio<.82;bias='BEARISH';break;case 'symmetrical-triangle':ok=down&&lowUp&&ratio<.82;break;case 'rising-wedge':ok=up&&lowUp&&u.m<d.m&&ratio<.82;bias='BEARISH';break;case 'falling-wedge':ok=down&&lowDown&&u.m>d.m&&ratio<.82;bias='BULLISH';break;case 'ascending-channel':ok=up&&lowUp&&ratio>=.85&&ratio<=1.15;break;case 'descending-channel':ok=down&&lowDown&&ratio>=.85&&ratio<=1.15;break;case 'rectangle':ok=flat(u.m)&&flat(d.m)&&ratio>=.85&&ratio<=1.15;break;case 'broadening':ok=u.m>0&&d.m<0&&ratio>1.2;break;}
  if(!ok||width0<atr*2)return [];const edge=u.at(last),fail=d.at(last);push(bias,[...ut,...dt],[[{i:start,price:u.at(start)},{i:last,price:edge}],[{i:start,price:d.at(start)},{i:last,price:fail}]],bias==='BEARISH'?fail:edge,bias==='BEARISH'?edge:fail);return result;
 }
 case 'bull-flag':case 'bear-flag':case 'bull-pennant':case 'bear-pennant':{
  const bull=r.kind.startsWith('bull'),pennant=r.kind.endsWith('pennant');const from=Math.max(0,last-45),mid=Math.floor((from+last)/2);const poleStart=c[from]!.close,poleEnd=bull?Math.max(...c.slice(from,mid).map(x=>x.high)):Math.min(...c.slice(from,mid).map(x=>x.low));const pole=Math.abs(poleEnd-poleStart);if(pole<atr*4)return [];
  const hs=hi.filter(x=>x.i>=mid),ls=lo.filter(x=>x.i>=mid);if(hs.length<2||ls.length<2)return [];const u=line(hs),d=line(ls),contract=(u.at(last)-d.at(last))/(u.at(mid)-d.at(mid));if(pennant?!(contract<.8):!(Math.abs(contract-1)<.35))return [];
  if(bull&&(u.m>=0||d.m>=0)||!bull&&(u.m<=0||d.m<=0))return [];const edge=bull?u.at(last):d.at(last);push(bull?'BULLISH':'BEARISH',[...hs,...ls],[[hs[0]!,hs.at(-1)!],[ls[0]!,ls.at(-1)!]],edge,bull?d.at(last):u.at(last));return result;
 }
 case 'cup-handle':case 'inverse-cup-handle':{
  const bull=r.kind==='cup-handle',from=Math.max(0,last-110),segment=c.slice(from);if(segment.length<30||segment.length>(r.maxBars??160))return [];
  // Mirror inverse cups into a bullish coordinate system so the geometry is symmetric.
  const qHigh=segment.map(x=>bull?x.high:-x.low),qLow=segment.map(x=>bull?x.low:-x.high);
  const handleStart=Math.floor(segment.length*.72),leftEnd=Math.floor(segment.length*.20),rightStart=Math.floor(segment.length*.62);
  const leftRim=Math.max(...qHigh.slice(0,leftEnd)),rightRim=Math.max(...qHigh.slice(rightStart,handleStart));
  const rimQ=(leftRim+rightRim)/2,bottomQ=Math.min(...qLow.slice(leftEnd,rightStart)),depth=rimQ-bottomQ;
  if(!near(leftRim,rightRim,tol)||depth<atr*3||depth/Math.max(Math.abs(rimQ),1e-9)>.45)return [];
  const bottom=leftEnd+qLow.slice(leftEnd,rightStart).indexOf(bottomQ),frac=bottom/segment.length;if(frac<.25||frac>.75)return [];
  // A rounded cup spends meaningful time near its lower third, not just one V-shaped candle.
  const lowerThird=segment.slice(leftEnd,rightStart).filter((_,i)=>qLow[leftEnd+i]!<=bottomQ+depth/3).length;
  if(lowerThird/Math.max(1,rightStart-leftEnd)<.20)return [];
  const handle=segment.slice(handleStart);if(handle.length<5)return [];
  const handleExtremeQ=bull?Math.min(...handle.map(x=>x.low)):Math.min(...handle.map(x=>-x.high));
  const retr=(rimQ-handleExtremeQ)/depth;if(retr<.10||retr>.50)return [];
  const rimPrice=bull?rimQ:-rimQ,bottomPrice=bull?bottomQ:-bottomQ,handlePrice=bull?handleExtremeQ:-handleExtremeQ;
  const p1={i:from+leftEnd,price:bull?leftRim:-leftRim},p2={i:from+bottom,price:bottomPrice},p3={i:last,price:handlePrice},p4={i:from+rightStart,price:bull?rightRim:-rightRim};
  push(bull?'BULLISH':'BEARISH',[p1,p2,p4,p3],[[p1,p2,p4],[p4,p3]],rimPrice,bottomPrice);return result;
 }
 case '123-bull':case '123-bear':{
  const bull=r.kind==='123-bull',s=bull?lo:hi;if(s.length<2)return [];const p1=s.at(-2)!,p3=s.at(-1)!;const between=(bull?hi:lo).filter(x=>x.i>p1.i&&x.i<p3.i).at(-1);if(!between)return [];const impulse=Math.abs(between.price-p1.price),retr=bull?(between.price-p3.price)/impulse:(p3.price-between.price)/impulse;if(impulse<atr*2||retr<.214||retr>.786)return [];push(bull?'BULLISH':'BEARISH',[p1,between,p3],[[p1,between,p3]],bull?between.price:p3.price,bull?p3.price:between.price);return result;
 }
 case 'three-rising-valleys':case 'three-falling-peaks':{
  const bull=r.kind==='three-rising-valleys',s=(bull?lo:hi).slice(-3);if(s.length<3)return [];if(bull?!(s[0]!.price<s[1]!.price&&s[1]!.price<s[2]!.price):!(s[0]!.price>s[1]!.price&&s[1]!.price>s[2]!.price))return [];push(bull?'BULLISH':'BEARISH',s,[[...s]],bull?lastHigh?.price??c[last]!.high:lastLow?.price??c[last]!.low,bull?s[0]!.price:s[0]!.price);return result;
 }
 case 'rounding-bottom':case 'rounding-top':{
  const bull=r.kind==='rounding-bottom',from=Math.max(0,last-110),seg=c.slice(from);if(seg.length<45)return [];
  // Normalize both directions to a bowl that descends into a broad base and recovers.
  const q=seg.map(x=>bull?(x.high+x.low)/2:-(x.high+x.low)/2),third=Math.floor(q.length/3);
  const left=avg(q.slice(0,third)),middle=avg(q.slice(third,2*third)),right=avg(q.slice(2*third));
  const depth=Math.min(left,right)-middle;
  if(depth<atr*2.5||!near(left,right,tol*1.5)||middle>=Math.min(left,right)-depth*.35)return [];
  const lowIdx=q.indexOf(Math.min(...q)),lowPrice=bull?c[from+lowIdx]!.low:c[from+lowIdx]!.high;
  const leftPt={i:from,price:bull?c[from]!.high:c[from]!.low},basePt={i:from+lowIdx,price:lowPrice},rightPt={i:last,price:bull?c[last]!.high:c[last]!.low};
  push(bull?'BULLISH':'BEARISH',[leftPt,basePt,rightPt],[[leftPt,basePt,rightPt]],rightPt.price,basePt.price);return result;
 }
 case 'v-bottom':case 'v-top':{
  const bull=r.kind==='v-bottom',ext=bull?lo.at(-1):hi.at(-1);if(!ext)return [];const left=c.slice(Math.max(0,ext.i-12),ext.i),right=c.slice(ext.i+1);if(left.length<5||right.length<5)return [];const a=bull?Math.max(...left.map(x=>x.high)):Math.min(...left.map(x=>x.low));const b=bull?Math.max(...right.map(x=>x.high)):Math.min(...right.map(x=>x.low));if(Math.abs(a-b)>atr*1.5)return [];if(Math.abs(a-ext.price)<atr*3)return [];const p1={i:Math.max(0,ext.i-left.length),price:a},p2=ext,p3={i:last,price:b};push(bull?'BULLISH':'BEARISH',[p1,p2,p3],[[p1,p2,p3]],b,ext.price);return result;
 }
 }
 return [];
}
