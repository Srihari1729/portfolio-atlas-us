import {cash, empty, escape as e, ink, nameOf, pct, svg} from './format.js';
import {paginate} from './rows.js';
import {pageHeader, symbolMark, tabs} from './views.js';

const byName = new Intl.Collator('en-US',{numeric:true});
const normalize = text => String(text??'').normalize('NFKD').toLowerCase()
  .replace(/\p{M}/gu,'').replace(/[^a-z0-9]+/g,' ').trim();
const keyFor = row => normalize(nameOf(row)).slice(0,1).toUpperCase().replace(/[^A-Z]/,'#') || '#';
const letterOptions = ['all',...'ABCDEFGHIJKLMNOPQRSTUVWXYZ','#'];

export function buildHoldingIndex(model) {
  const aliases = new Map();
  for(const account of model.selected) {
    for(const [oldName,currentName] of account.recon?.renamed ?? []) {
      const key=normalize(currentName);
      if(!aliases.has(key)) aliases.set(key,new Set());
      aliases.get(key).add(oldName);
    }
  }
  const rows = model.rows.slice().sort((a,b)=>byName.compare(nameOf(a),nameOf(b)));
  const tokens = new Map();
  const identity = new Map();
  function indexToken(token, row, weight) {
    if(!tokens.has(token)) tokens.set(token,new Map());
    const postings=tokens.get(token);
    postings.set(row.isin,Math.max(weight,postings.get(row.isin)??0));
  }
  for(const row of rows) {
    const symbol=row.marketQuote?.symbol??row.symbol;
    const names=new Set([row.label,row.name,...(aliases.get(normalize(row.name))??[])]);
    identity.set(row.isin,new Set([symbol,row.symbol,row.isin].filter(Boolean).flatMap(value=>[
      normalize(value),normalize(value).replaceAll(' ',''),
    ])));
    const fields=[
      [symbol,32],[row.symbol,25],[row.isin,28],...[...names].map(name=>[name,18]),
      [row.sector,6],[row.industry,7],[row.navType,5],[row.fund?.house,8],[row.fund?.category,5],
    ];
    for(const [field,weight] of fields) {
      const words=normalize(field).split(' ').filter(Boolean);
      const terms=new Set(words);
      if(weight>=25 && words.length>1) terms.add(words.join(''));
      for(const token of terms) {
        indexToken(token,row,weight+8);
        for(let length=1;length<token.length;length++) indexToken(token.slice(0,length),row,weight);
      }
    }
  }
  return {rows,tokens,identity};
}

export function lookup(index,query,{asset='all',letter='all'}={}) {
  const text=normalize(query);
  const words=[...new Set(text.split(' ').filter(Boolean))];
  const lists=words.map(word=>index.tokens.get(word)??new Map());
  const matches=index.rows.filter(row=>(asset==='all'||row.asset===asset) &&
    (letter==='all'||keyFor(row)===letter) && lists.every(postings=>postings.has(row.isin)));
  if(!words.length) return matches;
  const score=row=>(index.identity.get(row.isin).has(text)?100:0) +
    (normalize(nameOf(row)).startsWith(text)?12:0)+lists.reduce((sum,postings)=>sum+postings.get(row.isin),0);
  return matches.sort((a,b)=>score(b)-score(a));
}

export function holdingIndexResults(state,model) {
  const results=lookup(model.holdingIndex,state.indexQuery,{asset:state.indexAsset,letter:state.indexLetter});
  const page=paginate(results,state.indexPage,36,'index-page','securities');
  return (results.length?'<div class="index-results" aria-label="Holdings index results">'+page.rows.map(row=>{
      const id=[row.symbol||row.isin,row.sector||row.navType].filter(Boolean).join(' · ');
      return '<button class="index-result" data-security="'+e(row.isin)+'">'+symbolMark(row)+'<span class="index-identity"><b>'+e(nameOf(row))+'</b>'+
        '<small>'+e(id)+'</small></span><span class="index-owners">'+row.positions.map(p=>'<span>'+(p.account===2?'Funds & ETFs':'Stocks & other')+'</span>').join('')+
        '</span><span class="index-value"><b>'+cash(row.value,{privateMode:state.privateMode})+'</b><small class="'+ink(row.xirr)+'">'+
        (row.xirr==null?'XIRR —':'XIRR '+pct(row.xirr,1,true))+'</small></span>'+svg('ArrowUpRight',15)+'</button>';
    }).join('')+'</div>':empty('No matching holdings','Clear the search or choose another letter or asset type.'))+page.footer;
}

export function holdingIndex(state,model) {
  const available=new Set(lookup(model.holdingIndex,'',{asset:state.indexAsset}).map(keyFor));
  return pageHeader(state,'Browse holdings by name, ticker, sector or industry.')+
    '<section class="card index-card"><header class="index-toolbar"><label class="field-search">'+svg('Search',19)+
    '<input id="index-query" type="search" aria-label="Search holdings index" placeholder="Company, ticker, sector or industry" value="'+e(state.indexQuery)+'"></label>'+
    tabs('index-asset',[['all','All assets'],['Equity','Stocks'],['MF/ETF','Funds & ETFs']],state.indexAsset)+'</header>'+
    '<div class="alphabet" role="group" aria-label="Browse holdings by name">'+letterOptions.map(letter=>
      '<button data-action="index-letter" data-value="'+letter+'" aria-pressed="'+(state.indexLetter===letter)+'" '+
      (letter!=='all'&&!available.has(letter)?'disabled':'')+'>'+(letter==='all'?'A–Z':letter)+'</button>').join('')+'</div>'+
    '<div id="index-results" tabindex="-1">'+holdingIndexResults(state,model)+'</div></section>';
}
