// Durable desired-state outbox. Only opaque account/job IDs, booleans and ordering metadata.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FIELDS=['seen','archived','review_required'];
export function outboxOwner(userId,profileId){
 if(!UUID.test(userId||'')||!UUID.test(profileId||''))return null;
 return userId.toLowerCase()+':'+profileId.toLowerCase();
}
export function ownerBinding(owner){
 const [user,profile]=String(owner||'').split(':');
 if(outboxOwner(user,profile)!==owner)throw Error('Invalid outbox identity');
 return {expected_user_id:user,expected_profile_id:profile};
}
export function normalizePatch(patch){
 const result={};for(const field of FIELDS)if(typeof patch?.[field]==='boolean')result[field]=patch[field];
 if(!Object.keys(result).length)throw Error('Empty outbox patch');return result;
}
export function makeOutboxRecord(owner,jobId,patch,previous,revision,now){
 ownerBinding(owner);if(!UUID.test(jobId||'')||!revision)throw Error('Invalid outbox record');
 return {owner,jobId,patch:{...(previous?normalizePatch(previous.patch):{}),...normalizePatch(patch)},revision,queuedAt:previous?.queuedAt??now};
}
export function excludedOutboxIds(items){
 return new Set(items.filter(item=>item.patch.seen===true||item.patch.archived===true||item.patch.review_required===true).map(item=>item.jobId));
}
let databasePromise=null;
function openDatabase(){
 if(!databasePromise)databasePromise=new Promise((resolve,reject)=>{
  if(!globalThis.indexedDB){reject(Error('IndexedDB unavailable'));return;}
  const request=globalThis.indexedDB.open('jscc-zapping-outbox-v1',1);
  request.onupgradeneeded=()=>{const store=request.result.createObjectStore('patches',{keyPath:['owner','jobId']});store.createIndex('owner','owner');};
  request.onsuccess=()=>{const db=request.result;db.onversionchange=()=>{db.close();databasePromise=null;};resolve(db);};
  request.onerror=()=>reject(request.error||Error('Cannot open outbox'));
  request.onblocked=()=>reject(Error('Outbox upgrade blocked'));
 }).catch(error=>{databasePromise=null;throw error;});
 return databasePromise;
}
async function transaction(mode,perform){
 const db=await openDatabase();
 return new Promise((resolve,reject)=>{
  const tx=db.transaction('patches',mode),store=tx.objectStore('patches');let value;
  tx.oncomplete=()=>resolve(value);tx.onabort=()=>reject(tx.error||Error('Outbox transaction aborted'));tx.onerror=()=>reject(tx.error||Error('Outbox transaction failed'));
  try{perform(store,result=>{value=result;},tx);}catch(error){try{tx.abort();}catch{}reject(error);}
 });
}
export async function readOutbox(owner){
 ownerBinding(owner);
 return transaction('readonly',(store,done)=>{const request=store.index('owner').getAll(owner);request.onsuccess=()=>done(request.result.sort((a,b)=>a.queuedAt-b.queuedAt||a.jobId.localeCompare(b.jobId)));});
}
export async function queueOutboxPatch(owner,jobId,patch){
 ownerBinding(owner);normalizePatch(patch);
 const revision=globalThis.crypto.randomUUID(),now=Date.now();
 return transaction('readwrite',(store,done,tx)=>{
  const request=store.get([owner,jobId]);request.onsuccess=()=>{
   try{const item=makeOutboxRecord(owner,jobId,patch,request.result,revision,now);store.put(item);done(item);}catch{tx.abort();}
  };
 });
}
export async function ackOutboxPatch(owner,jobId,revision){
 ownerBinding(owner);
 return transaction('readwrite',(store,done)=>{
  const request=store.get([owner,jobId]);request.onsuccess=()=>{
   if(request.result?.revision===revision){store.delete([owner,jobId]);done(true);}else done(false);
  };
 });
}
export async function purgeOutbox(owner){
 ownerBinding(owner);return transaction('readwrite',(store,done)=>{
  const request=store.index('owner').openKeyCursor(globalThis.IDBKeyRange.only(owner));request.onsuccess=()=>{
   const cursor=request.result;if(cursor){store.delete(cursor.primaryKey);cursor.continue();}else done(true);
  };
 });
}
