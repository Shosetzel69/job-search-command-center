// Read-only directory, deliberately not an input to source activation or Retrieve.
function httpsLink(value) {
  try {
    const url=new URL(value);
    return url.protocol==='https:' && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

export function portalDirectoryRows(inventory, sources=[], {query='',filter='all'}={}) {
  const registry=new Map(sources.map(source=>[source.id,source]));
  const names=new Map(sources.map(source=>[String(source.name||'').trim().toLowerCase(),source]));
  const needle=String(query).trim().toLowerCase();
  return (inventory?.candidates||[]).map(candidate=>{
    const existing=registry.get(candidate.catalog_match)||names.get(String(candidate.name||'').trim().toLowerCase());
    const review=candidate.personal_review||{};
    return {id:candidate.id,name:candidate.name,
      url:httpsLink(existing?.url)||httpsLink(review.route),
      disposition:review.disposition||'UNREVIEWED',
      note:review.restriction||'',
      wp6Readiness:candidate.operational_readiness?.state||'NOT_READY',
      wp6Blocker:candidate.operational_readiness?.blocker||'VALIDATION_PENDING',
      registryPresent:Boolean(existing),
      registryActive:existing?.active===true && existing?.policyExcluded!==true && existing?.policy_excluded!==true};
  }).filter(row=>(filter==='all'||filter===row.disposition)&&(!needle||[row.name,row.url,row.note].some(value=>String(value||'').toLowerCase().includes(needle))))
    .sort((a,b)=>a.name.localeCompare(b.name));
}
