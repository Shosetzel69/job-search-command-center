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
 card.dataset.density='normal';
 let budget=measure();
 if(budget.available<0){card.dataset.density='compact';budget=measure();}
 // Read line-height while the paragraph is hidden: computed line-height remains available.
 const lineHeight=parseFloat(win.getComputedStyle(description).lineHeight);
 const max=win.innerWidth<768&&win.innerHeight<=740?2:4;
 const lines=description.textContent.trim()?wholeDescriptionLines(budget.available-budget.gap,lineHeight,max):0;
 if(description.dataset.lines!==String(lines))description.dataset.lines=String(lines);
 if(description.style.getPropertyValue('--rb-description-lines')!==String(lines))description.style.setProperty('--rb-description-lines',String(lines));
 return {lines,requiredFits:budget.available>=0};
}
