import { getPool, withTransaction } from './pool.js';
import { devPurgeActive } from '../runtime-gcp.js';
import { devProductRuntime } from '../dev-installation.js';

import { PERSONAL_TABLES } from './personal-table-registry.js';
export { PERSONAL_TABLES };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function httpError(message, status) {
  return Object.assign(new Error(message), { status });
}

export function requireUuid(value, label) {
  const normalized = String(value || '').trim();
  if (!UUID_RE.test(normalized)) throw httpError(`${label} is invalid`, 400);
  return normalized;
}

function requireTenantAuthContext(authContext) {
  if (!authContext?.user_id || !authContext?.profile_id) {
    throw httpError('Authenticated tenant context is required', 401);
  }
  return Object.freeze({
    user_id:requireUuid(authContext.user_id, 'user_id'),
    profile_id:requireUuid(authContext.profile_id, 'profile_id'),
    role:String(authContext.role || ''),
    status:String(authContext.status || ''),
  });
}

export async function establishTenantContext(tx, profileId) {
  const tenantId = requireUuid(profileId, 'profile_id');
  await tx.query(`SET LOCAL nile.tenant_id = '${tenantId}'`);
  const result = await tx.query(
    "SELECT current_setting('nile.tenant_id', true) AS tenant_id",
  );
  const established = String(result.rows?.[0]?.tenant_id || '').trim();
  if (established !== tenantId) {
    throw httpError('Nile tenant context could not be established', 503);
  }
  return tenantId;
}

export async function withTenantTransaction(
  authContext,
  fn,
  { env = process.env, db = getPool(env) } = {},
) {
  if (typeof fn !== 'function') throw new TypeError('tenant transaction callback is required');
  const context = requireTenantAuthContext(authContext);

  return withTransaction(async tx => {
    const tenantId = await establishTenantContext(tx, context.profile_id);
    const tenantTx = Object.freeze({
      tenantId,
      authContext:context,
      query:(text, params=[]) => tx.query(text, params),
    });
    return fn(tenantTx);
  }, { env, db });
}

// DEV diagnostics only: fixed repository callbacks, rollback even on success.
// A global account lookup is separate from the tenant transaction because Nile
// requires tenant selection before the first query that establishes a snapshot.
async function devDiagnosticReadOnly(env,db,tenantId,fn) {
  if(env.APP_ENV!=='dev' || env.JSCC_DEV_NILE_DIAGNOSTICS!=='true') throw httpError('Diagnostic disabled',404);
  let stage='connect',client,discard=true;
  try {
    client=await db.connect();
    stage='begin';
    await client.query('BEGIN READ ONLY');
    if(tenantId) {
      await establishTenantContext({query:(sql,params)=>{
        stage=sql.startsWith('SET LOCAL nile.tenant_id')?'tenant_set':'tenant_verify';
        return client.query(sql,params);
      }},tenantId);
    }
    stage='statement_timeout';
    await client.query("SET LOCAL statement_timeout='10000ms'");
    stage='lock_timeout';
    await client.query("SET LOCAL lock_timeout='1000ms'");
    stage='database_guard';
    const check=(await client.query("SELECT current_database() AS db, current_setting('transaction_read_only') AS ro")).rows?.[0];
    if(check?.db!=='jobsearch_dev'||check.ro!=='on') throw httpError('Diagnostic database guard failed',503);
    stage='callback';
    return await fn((sql,params=[])=>client.query(sql,params));
  } catch(error) {
    if(stage!=='callback') error.diagnosticStage=stage;
    throw error;
  } finally {
    if(client){
      try {await client.query('ROLLBACK');discard=false;}
      catch(error){error.diagnosticStage='rollback';throw error;}
      finally {client.release(discard);}
    }
  }
}
export async function withDevDiagnosticAccountLookup(fn,{env=process.env,db=getPool(env)}={}) {
  return devDiagnosticReadOnly(env,db,null,query=>fn(Object.freeze({query})));
}
export async function withDevDiagnosticTransaction(authContext,fn,{env=process.env,db=getPool(env)}={}) {
  const context=requireTenantAuthContext(authContext);
  if(context.status!=='ACTIVE')throw httpError('Diagnostic account unavailable',403);
  return devDiagnosticReadOnly(env,db,context.profile_id,query=>fn(Object.freeze({tenantId:context.profile_id,authContext:context,query})));
}

// Managed Nile requires tenants-table DML to be the first SQL statement after BEGIN.
export async function createTenantFirst(tx, profileId) {
  const tenantId = requireUuid(profileId, 'profile_id');
  const tenantName = `jscc-${tenantId}`;
  await tx.query(
    'INSERT INTO tenants(id, name) VALUES ($1, $2)',
    [tenantId, tenantName],
  );
  return Object.freeze({ tenant_id:tenantId, tenant_name:tenantName });
}

export async function ensureTenant(
  profileId,
  { env = process.env, db = getPool(env) } = {},
) {
  const tenantId = requireUuid(profileId, 'profile_id');
  try {
    return await withTransaction(
      tx => createTenantFirst(tx, tenantId),
      { env, db },
    );
  } catch (error) {
    if (error?.code !== '23505') throw error;
    const existing = await db.query(
      'SELECT id, name FROM tenants WHERE id=$1',
      [tenantId],
    );
    const row = existing.rows?.[0];
    if (!row) throw httpError('Nile tenant creation collided without a tenant row', 503);
    return Object.freeze({ tenant_id:String(row.id), tenant_name:String(row.name), existing:true });
  }
}

export async function verifyTenantMapping(
  profileId,
  { env = process.env, db = getPool(env) } = {},
) {
  const tenantId = requireUuid(profileId, 'profile_id');
  const result = await db.query(
    'SELECT id, name FROM tenants WHERE id=$1',
    [tenantId],
  );
  const row = result.rows?.[0];
  if (!row || String(row.id) !== tenantId) {
    throw httpError('Account tenant mapping is unavailable', 503);
  }
  return Object.freeze({ tenant_id:tenantId, tenant_name:String(row.name || '') });
}

export async function deleteTenantFirst(tx, profileId) {
  const tenantId = requireUuid(profileId, 'profile_id');
  const result = await tx.query(
    'DELETE FROM tenants WHERE id=$1 RETURNING id',
    [tenantId],
  );
  return Object.freeze({
    tenant_id:tenantId,
    deleted:Boolean(result.rows?.length),
  });
}

export async function deleteTenantDomain(
  profileId,
  { env = process.env, db = getPool(env) } = {},
) {
  const tenantId = requireUuid(profileId, 'profile_id');
  return withTransaction(
    tx => deleteTenantFirst(tx, tenantId),
    { env, db },
  );
}

// Narrow lifecycle aggregate verification only. No personal payload or identifiers
// are returned to callers beyond the already-known target profile id.
export async function verifyTenantPersonalResidue(
  profileId,
  { env = process.env, db = getPool(env) } = {},
) {
  const tenantId = requireUuid(profileId, 'profile_id');
  const result = await db.query(
    `SELECT
       (SELECT count(*)::integer FROM tenants WHERE id=$1) AS tenants,
       ${PERSONAL_TABLES.map(table => `(SELECT count(*)::integer FROM ${table} WHERE tenant_id=$1) AS ${table}`).join(',\n       ')}`,
    [tenantId],
  );
  const counts = result.rows?.[0];
  if (env.APP_ENV==='dev' && env.JSCC_PRIVATE_SCHEMA_LIFECYCLE_ENABLED==='true') {
    const privateResidue=await db.query('SELECT count(*)::integer AS count FROM private_source_posting WHERE tenant_id=$1',[tenantId]);
    if(privateResidue.rows?.[0]?.count!==0)throw httpError('Tenant deletion left private posting residue',503);
  }
  if (!counts || ['tenants', ...PERSONAL_TABLES].some(table =>
    counts[table] === undefined || counts[table] === null || Number(counts[table]) !== 0
  )) {
    throw httpError('Tenant deletion left personal residue', 503);
  }
  return Object.freeze({ status:'ok', profile_id:tenantId });
}

export async function resolveAccountDeletionTarget(
  db,
  userId,
) {
  const accountId = requireUuid(userId, 'user_id');
  const result = await db.query(
    `SELECT a.user_id, a.status, a.deletion_started_at, a.deletion_initiated_by,
            p.profile_id, p.provisioned_at
       FROM app_user a
       LEFT JOIN profile p ON p.user_id = a.user_id
      WHERE a.user_id=$1`,
    [accountId],
  );
  const row = result.rows?.[0];
  if (!row) return Object.freeze({ result:'NOT_FOUND', user_id:accountId, profile_id:null });
  if (!row.profile_id) {
    throw httpError('Account profile mapping is unavailable; delete aborted', 503);
  }
  return Object.freeze({
    result:'FOUND',
    user_id:accountId,
    profile_id:requireUuid(row.profile_id, 'profile_id'),
    status:String(row.status || ''),
    provisioned_at:row.provisioned_at || null,
    deletion_started_at:row.deletion_started_at || null,
    deletion_initiated_by:row.deletion_initiated_by || null,
  });
}


// Same existing active Search Profile row lock as preference updates.
// In DEV, a writer admitted before maintenance must drain before tenant purge;
// writers admitted afterwards fail closed while the generation lock exists.
async function lockActiveProfileRows(tx, tenantId) {
  return tx.query(`SELECT search_profile_id FROM search_profile
    WHERE tenant_id=$1 AND status='ACTIVE' ORDER BY created_at, search_profile_id FOR UPDATE`,[tenantId]);
}
export async function lockActiveEvaluationProfile(tx) {
  const locked=await lockActiveProfileRows(tx,tx.tenantId);
  if (locked.rows?.length!==1) throw httpError('Exactly one active Search Profile required',503);
  return String(locked.rows[0].search_profile_id);
}
export async function guardDevProjectionWrite(tx, env) {
  if (!devProductRuntime(env)) return;
  const profileId=await lockActiveEvaluationProfile(tx);
  if (await devPurgeActive(env)) throw httpError('DEV DB Purge in progress',409);
  return profileId;
}

// Owner-authorized, DEV-only corpus maintenance. No caller-supplied tenant,
// table or SQL; only job-derived projections are reset, never personal content.
export async function purgeDevJobProjections(authContext, env = process.env, { db, assertHeld } = {}) {
  if (authContext?.role !== 'ADMIN' || authContext?.status !== 'ACTIVE' || !authContext?.user_id) {
    throw httpError('Active ADMIN required', 403);
  }
  requireUuid(authContext.user_id, 'user_id');
  if (env.APP_ENV !== 'dev' || env.GCP_PROJECT_ID !== 'jscc-dev' || env.JSCC_RUNTIME_BACKEND !== 'gcp') {
    throw httpError('DB Purge is DEV only', 403);
  }
  if (typeof assertHeld !== 'function') throw httpError('Maintenance lock required', 503);
  db ||= getPool(env);
  await assertHeld();
  const guard = await db.query('SELECT current_database() AS database');
  if (guard.rows?.[0]?.database !== 'jobsearch_dev') throw httpError('DEV database required', 503);
  const tenants = await db.query('SELECT id FROM tenants ORDER BY id');
  const counts = { profile_job_evaluation:0, profile_job_state:0, profile_job_count_snapshots:0, refresh_requests:0 };
  const privateLifecycle=env.JSCC_PRIVATE_SCHEMA_LIFECYCLE_ENABLED==='true';
  if(privateLifecycle)counts.private_source_posting=0;
  for (const row of tenants.rows || []) {
    await assertHeld();
    const tenantId = requireUuid(row.id, 'maintenance tenant');
    const removed = await withTransaction(async tx => {
      await establishTenantContext(tx, tenantId);
      await lockActiveProfileRows(tx,tenantId);
      await assertHeld();
      return {
        profile_job_evaluation:(await tx.query('DELETE FROM profile_job_evaluation WHERE tenant_id=$1',[tenantId])).rowCount,
        profile_job_state:(await tx.query('DELETE FROM profile_job_state WHERE tenant_id=$1',[tenantId])).rowCount,
        profile_job_count_snapshots:(await tx.query('DELETE FROM profile_job_count_snapshots WHERE tenant_id=$1',[tenantId])).rowCount,
        refresh_requests:(await tx.query('DELETE FROM refresh_requests WHERE tenant_id=$1',[tenantId])).rowCount,
        ...(privateLifecycle?{private_source_posting:(await tx.query('DELETE FROM private_source_posting WHERE tenant_id=$1',[tenantId])).rowCount}:{}),
      };
    }, { env, db });
    for (const key of Object.keys(counts)) counts[key] += Number(removed[key] || 0);
  }
  await assertHeld();
  // Global mode only for aggregate verification; no identifiers or payloads returned.
  const residue = await db.query(`SELECT
    (SELECT count(*)::int FROM profile_job_evaluation) AS evaluations,
    (SELECT count(*)::int FROM profile_job_state) AS states,
    (SELECT count(*)::int FROM profile_job_count_snapshots) AS snapshots,
    (SELECT count(*)::int FROM refresh_requests) AS requests`);
  if (!residue.rows?.[0] || Object.values(residue.rows[0]).some(n => Number(n) !== 0)) {
    throw httpError('Job projection residue; maintenance lock retained', 503);
  }
  if(privateLifecycle){
    const privateResidue=await db.query('SELECT count(*)::integer AS count FROM private_source_posting');
    if(privateResidue.rows?.[0]?.count!==0)throw httpError('Private posting residue; maintenance lock retained',503);
  }
  return counts;
}

// #589: fixed bounded consistency checks for the configured diagnostic tenant.
// No caller-supplied tenant, table, SQL or data rows; no global data export.
export async function collectDevTenantInvariants(tx){
 const require=(ok,code)=>{if(!ok)throw Error(code);};
 const boundedRows=(r,max)=>{require(Array.isArray(r?.rows)&&r.rows.length<=max,'tenant_invariant_metadata_invalid');return r.rows;};
 const id=tx?.tenantId;
 require(typeof id==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id),
  'tenant_invariant_scope_invalid');
 const guard=boundedRows(await tx.query("SELECT current_database() AS db, current_setting('transaction_read_only') AS ro, current_setting('nile.tenant_id', true) AS tenant"),1);
 require(guard.length===1&&guard[0].db==='jobsearch_dev'&&guard[0].ro==='on'&&guard[0].tenant===id,'tenant_invariant_scope_invalid');
 // Two is a saturation bound for uniqueness/existence, not a total count.
 const rows=boundedRows(await tx.query(
  `SELECT
   (SELECT count(*)::integer FROM (SELECT 1 FROM search_profile WHERE tenant_id=$1 AND status='ACTIVE' LIMIT 2) a) AS active_profiles,
   (SELECT count(*)::integer FROM (SELECT 1 FROM search_profile sp
      LEFT JOIN search_profile_preferences p ON p.tenant_id=sp.tenant_id AND p.search_profile_id=sp.search_profile_id
      WHERE sp.tenant_id=$1 AND sp.status='ACTIVE' AND p.search_profile_id IS NULL LIMIT 2) b) AS missing_preferences`,[id]),1);
 const row=rows[0],valid=x=>Number.isInteger(x)&&x>=0&&x<=2;
 require(rows.length===1&&valid(row.active_profiles)&&valid(row.missing_preferences)&&
  row.missing_preferences<=row.active_profiles,'tenant_invariant_metadata_invalid');
 return {database:'jobsearch_dev',read_only:true,scope:'configured_diagnostic_tenant',saturation_limit:2,
  active_profiles:row.active_profiles,missing_preferences:row.missing_preferences,
  foundation_state:row.active_profiles===1&&row.missing_preferences===0?'CONSISTENT':'INCONSISTENT',
  complete_database_validation:false,repair_authorized:false};
}
