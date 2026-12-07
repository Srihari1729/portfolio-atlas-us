export const stored = (key,fallback) => {try{return JSON.parse(localStorage.getItem('atlas-glass-iii-us:'+(document.documentElement.dataset.account||'report')+':'+key)) ?? fallback;}catch{return fallback;}};
export const persist = (key,value) => {try{localStorage.setItem('atlas-glass-iii-us:'+(document.documentElement.dataset.account||'report')+':'+key,JSON.stringify(value));}catch{}};
