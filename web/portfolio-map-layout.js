import {treemap} from './model.js';
import {shortName, ticker} from './format.js';

export const segmentOf = row => row.asset === 'Equity' ? row.sector || 'Unclassified' : row.navType || 'Funds';
export function companyName(row) {
  const symbol=ticker(row);
  const label=shortName(row)||symbol;
  if(label.toLowerCase()===symbol.toLowerCase())return symbol;
  return label.replace(/^(?:The|THE) /,'')
    .replace(/\s+(?:Inc|Corp|Corporation|ltd|limited)\.?$/i,'').replace(/\bAnd\b/g,'&');
}
const areaOf = (row, equal) => equal ? 1 : Math.max(0, row.value ?? 0);
const total = items => items.reduce((s,item)=>s+item.value,0);

// A proportional rectangle belongs to one holding throughout. The positive values
// in each sector always sum to the area allocated to that sector.
export function portfolioLayout(rows,width,height,{size,grouped,sector}) {
  const equal=size==='equal', grouping=grouped && !sector;
  const leaves=rows.map(row=>({key:row.isin,row,value:areaOf(row,equal)})).filter(leaf=>leaf.value>0);
  if(!leaves.length || width<2 || height<2)return {groups:[],tiles:[]};
  const byGroup=new Map();
  for(const leaf of leaves){
    const name=grouping?segmentOf(leaf.row):'';
    if(!byGroup.has(name))byGroup.set(name,[]);
    byGroup.get(name).push(leaf);
  }
  const sectors=Array.from(byGroup,([name,members])=>({name,members,value:total(members)}));
  const groups=[],tiles=[];
  for(const group of treemap(sectors,width,height)){
    const pad=grouping?Math.min(2,group.w/5,group.h/5):0;
    const header=grouping && group.w>=65 && group.h>=58 ? 23:0;
    const w=group.w-2*pad,h=group.h-header-2*pad;
    if(grouping)groups.push({...group,header});
    for(const tile of treemap(group.members,w,h)){
      tiles.push({...tile,x:group.x+pad+tile.x,y:group.y+pad+header+tile.y,group:group.name});
    }
  }
  return {groups,tiles};
}

let context, widthCache = new Map();
export function measuredWidth(text,size,weight,font) {
  if (!context) context=document.createElement('canvas').getContext('2d');
  const fontSpec=weight+' '+size+'px '+font;
  const key=fontSpec+'|'+text;
  let width=widthCache.get(key);
  if (width===undefined) {
    context.font=fontSpec;
    width=Math.ceil(context.measureText(text).width);
    if (widthCache.size>8000) widthCache.clear();
    widthCache.set(key,width);
  }
  return width;
}

// Test actual glyph advance against the rendered tile width; never clip a ticker.
export const compactFace='"Avenir Next Condensed","Arial Narrow",sans-serif';
export function labelPlan(tile,company,symbol,primary,secondary,font) {
  const w=Math.floor(tile.w)-8, h=Math.floor(tile.h)-5;
  if (h<15 || w<19) return {};
  const fits=(text,px,weight)=>measuredWidth(text,px,weight,font)<=w;
  const words=company.split(/\s+/);
  const linesAt=(size)=>{
    const lines=[];
    for(const word of words) {
      if(!fits(word,size,700)) return null;
      const i=lines.length-1, next=i>=0 ? lines[i]+' '+word : word;
      if(i>=0 && fits(next,size,700)) lines[i]=next;
      else lines.push(word);
    }
    return lines.length<=3 ? lines : null;
  };
  const distinct=symbol && symbol.toLowerCase()!==company.toLowerCase();
  const symbolFits=distinct && measuredWidth(symbol,12,600,compactFace)<=w;
  const secondaryFits=secondary && measuredWidth(secondary,12,550,compactFace)<=w;
  let best=null,score=-1;
  for (const px of [20,17,15,13,12]) {
    if (px>(h>130 ? 20 : h>85 ? 17 : 14)) continue;
    const lines=linesAt(px);
    if(!lines)continue;
    for(const valueSize of [24,20,17,14,12,0]) {
      if(!primary && valueSize || valueSize && (!fits(primary,valueSize,600) || valueSize>(h>=100 ? 24 : h>=65 ? 17 : 14)))continue;
      const base=lines.length*px*1.1+(valueSize?valueSize*1.12+3:0);
      if(base>h)continue;
      const showSymbol=symbolFits && base+14.5<=h;
      const showSecondary=secondaryFits && base+(showSymbol?14.5:0)+15.5<=h;
      const candidate=(valueSize?1000:0)+(showSymbol?300:0)+(showSecondary?100:0)+px+valueSize/2;
      if(candidate>score) {score=candidate;best={lines,titleSize:px,valueSize,showSymbol,showSecondary};}
    }
  }
  if(best)return best;
  if(symbol && measuredWidth(symbol,12,600,compactFace)<=w && h>=15)
    return {lines:[symbol],symbolOnly:true,titleSize:12,valueSize:primary && fits(primary,12,600) && h>=32 ? 12:0};
  return {};
}

export function adjacentTile(tiles, currentKey, key) {
  const current=tiles.find(t=>t.key===currentKey);
  if (!current) return tiles[0];
  const dx=key==='ArrowRight'?1:key==='ArrowLeft'?-1:0;
  const dy=key==='ArrowDown'?1:key==='ArrowUp'?-1:0;
  const x=current.x+current.w/2,y=current.y+current.h/2;
  let nearest=null,best=Infinity;
  for(const tile of tiles) {
    const cx=tile.x+tile.w/2-x,cy=tile.y+tile.h/2-y;
    const along=cx*dx+cy*dy,cross=Math.abs(cx*dy-cy*dx);
    if (along<=0.1) continue;
    const score=along+3*cross+cross*cross/along;
    if (score<best) {best=score;nearest=tile;}
  }
  return nearest;
}
