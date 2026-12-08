// Presentation-only helpers: do not modify listing, FIT or outbox semantics.
export function mobileNavState(view,moreOpen){
 const page=['archived','criteria','admin'].includes(view)?'more':view;
 return {page,active:moreOpen?'more':page};
}
export function formatBuildDate(value,language){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return '—';
 const date=new Date(value+'T00:00:00Z');
 if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==value)return '—';
 return new Intl.DateTimeFormat(language==='ro'?'ro-RO':'en-GB',{weekday:'short',day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(date);
}
export function wholeDescriptionLines(available,lineHeight,max=4){
 if(!Number.isFinite(available)||!Number.isFinite(lineHeight)||lineHeight<=0)return 0;
 return Math.max(0,Math.min(max,Math.floor((available-1)/lineHeight)));
}
// Measure required blocks with the optional description removed. The source's
// auto top margin consumes surplus space and is intentionally not reserved.
export function fitCardDescription(card){
 const win=card?.ownerDocument?.defaultView;
 const description=card?.querySelector('.z-description');
 if(!win||!description)return;
 const measure=()=>{
  const css=win.getComputedStyle(card);
  const gap=parseFloat(css.rowGap)||0;
  const blocks=[...card.children].filter(node=>node!==description&&win.getComputedStyle(node).display!=='none');
  const required=blocks.reduce((sum,node)=>{
   const style=win.getComputedStyle(node);
   return sum+node.offsetHeight+(node.classList.contains('z-source')?0:parseFloat(style.marginTop)||0)+(parseFloat(style.marginBottom)||0);
  },0)+Math.max(0,blocks.length-1)*gap;
  return {available:card.clientHeight-(parseFloat(css.paddingTop)||0)-(parseFloat(css.paddingBottom)||0)-required,gap};
 };
 // C5 includes the description. Compact required blocks before giving up its
 // two-line budget at AC3 (never invent text for a short/empty JD).
 card.dataset.density='normal';
 let budget=measure();
 // Read line-height while the paragraph is hidden: computed line-height remains available.
 const lineHeight=parseFloat(win.getComputedStyle(description).lineHeight);
 const acViewport=(win.innerWidth>=390&&win.innerWidth<768&&win.innerHeight>=844)||(win.innerWidth>=1200&&win.innerHeight>=900);
 const targetLines=acViewport&&description.textContent.trim()?2:0;
 if(budget.available<0||wholeDescriptionLines(budget.available-budget.gap,lineHeight)<targetLines){
  card.dataset.density='compact';budget=measure();
 }
 const max=win.innerWidth<768&&win.innerHeight<=740?2:4;
 const lines=description.textContent.trim()?wholeDescriptionLines(budget.available-budget.gap,lineHeight,max):0;
 if(description.dataset.lines!==String(lines))description.dataset.lines=String(lines);
 if(description.style.getPropertyValue('--rb-description-lines')!==String(lines))description.style.setProperty('--rb-description-lines',String(lines));
 return {lines,requiredFits:budget.available>=0};
}

 // Deterministic UTC source date; missing provenance is displayed as unknown.
 export function sourceDateFromEpoch(value){
  if(typeof value!=='string'||!/^\d{1,12}$/.test(value))return null;
  const seconds=Number(value),date=new Date(seconds*1000);
  return Number.isSafeInteger(seconds)&&Number.isFinite(date.getTime())&&date.getUTCFullYear()>=1970&&date.getUTCFullYear()<=9999?date.toISOString().slice(0,10):null;
 }
