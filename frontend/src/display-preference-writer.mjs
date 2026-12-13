// #515: serialize writes, coalesce queued changes and keep failures retryable.
export function createDisplayPreferenceWriter({initial,send,isCurrent,onStatus=()=>{}}) {
  let saved=JSON.stringify(initial),desired=saved,busy=null;
  function pump(){
    if(!isCurrent())return Promise.resolve(false);
    if(busy)return busy;
    if(saved===desired){onStatus('saved');return Promise.resolve(true);}
    busy=(async()=>{
      onStatus('saving');
      try{
        while(isCurrent()&&saved!==desired){
          const next=desired;
          await send(JSON.parse(next));
          if(!isCurrent())return false;
          saved=next;
        }
        if(isCurrent())onStatus('saved');
        return isCurrent();
      }catch(error){
        if(isCurrent())onStatus('error',error);
        return false;
      }
    })().finally(()=>{busy=null;});
    return busy;
  }
  return {
    offer(value){
      if(!isCurrent())return Promise.resolve(false);
      const next=JSON.stringify(value);
      if(next===desired)return busy||Promise.resolve(saved===desired);
      desired=next;
      return pump();
    },
    flush:pump,
  };
}
