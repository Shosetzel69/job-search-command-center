// #659: bound zero-progress retries without changing authoritative FIT semantics.
export function evaluationPollTransition(state,result) {
  const previous=state.cursor??null;
  const status=result?.status;
  const cursor=status==='INVALIDATED'?null:
    ['INCOMPLETE','RETRY'].includes(status)&&Object.hasOwn(result,'scan_cursor')
      ?result.scan_cursor??null:previous;
  const progress=(status==='INCOMPLETE'||status==='RETRY')&&
    ((typeof cursor==='string'&&cursor!==previous)||Number(result.evaluated)>0);
  const stalls=progress?0:state.stalls+1;
  const next={cursor,stalls};
  if(status==='COMPLETE'||stalls>=3)return {state:next,action:'refresh',delay:0};
  return {state:next,action:'poll',delay:progress&&status==='INCOMPLETE'?150:Math.min(4800,1200*2**Math.max(0,stalls-1))};
}
