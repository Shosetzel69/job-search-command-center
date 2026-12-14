import { assertFitWeightStepForSave } from '../../shared/fit-v2.mjs';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import {
  applyUserConfigPatch,
  readNomenclatures,
  readProtectedRuntimeData,
  validateEffectiveSearchConfig,
  validateUserConfigPatch,
} from './index.js';
import {
  beginRefreshRequest,
  finishRefreshRequest,
  refreshRequestStatus,
  capacityStatus,
  createApplication,
  createSession,
  deleteAccount,
  deleteOwnAccount,
  deleteApplication,
  effectiveConfig,
  updateApplication,
  listProfileJobs,
  listAccounts,
  listApplications,
  operationalHistory,
  collectionFreshness,
  navigationCounts,
  readCollectionPolicy,
  resolveOrProvisionGoogleIdentity,
  ownerBootstrapPending,
  resolveSession,
  revokeSession,
  saveCapacityPolicy,
  saveCollectionPolicy,
  savePreferences,
  readDisplayPreferences,
  saveDisplayPreferences,
  advancePreparedTenantModel,
  saveSchedulerConfig,
  splitLegacyConfig,
  schedulerConfig,
  setAccountStatus,
  setJobState,
} from './multiuser-repository.js';
import { clearSessionCookie, cookieValue, sessionCookie } from './session-cookie.js';
import { userRefresh } from './user-refresh.js';
import { privateFeed } from './private-feed.js';
import { adminCoverageSnapshot } from './coverage.js';
import { adminRefresh } from './admin-refresh.js';
import { adminDbPurge } from './admin-db-purge.js';
import { devPurgeActive } from './runtime-gcp.js';
import { advanceProfileEvaluation } from './evaluation-advance.js';
import { listGlobalProfileJobs } from './global-job-listing.js';
import {assertJobStateOwner} from './job-state-owner.js';
import {normalizeDisplayPreferences,validateDisplayPreferences} from '../../shared/display-preferences.mjs';

import {emailAuthReady,executeEmailAuth} from './email-auth-service.js';

const GOOGLE_JWKS = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
const COOKIE_SENTINEL = '__JSCC_COOKIE_SESSION__';
const SYSTEM_PATCH_KEYS = new Set([
  'jobspipeMode',
  'jobspipeEnabled',
  'jobspipeApifyMaxItems',
  'jobspipeDirectRunBudget',
  'jobspipeDirectMonthlyGuard',
  'collection_freshness_hours',
  'posting_max_age_hours',
  'source_strategy',
  'web_browser_fallback_enabled',
  'jobspipe_credit_budget_per_run',
  'jobspipe_monthly_credit_guard',
  'jobspipe_incremental_overlap_minutes',
  'jobspipe_mode',
  'jobspipe_apify_max_items_per_run',
  'user_refresh_enabled',
  'coverage_min_corpus_volume',
  'coverage_max_corpus_volume',
  'coverage_min_source_diversity',
  'coverage_refresh_cooldown_hours',
]);

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers:{ 'content-type':'application/json; charset=utf-8', 'cache-control':'no-store', ...headers },
  });
}

function bearer(request) {
  const match = String(request.headers.get('Authorization') || '').match(/^Bearer\s+(.+)$/i);
  return match?.[1] || null;
}

function sameOrigin(request, env) {
  const origin = request.headers.get('Origin');
  return !origin || origin === env.FRONTEND_ORIGIN;
}

function requireSameOrigin(request, env) {
  if (!sameOrigin(request, env)) throw Object.assign(new Error('Origin not allowed'), { status:403 });
}

function withCookie(response, value) {
  const headers = new Headers(response.headers);
  headers.append('set-cookie', value);
  return new Response(response.body, { status:response.status, statusText:response.statusText, headers });
}

function summary(context) {
  return {
    status:'ok',
    user_id:context.user_id,
    profile_id:context.profile_id,
    role:context.role,
    account_status:context.status,
    email:context.email || null,
  };
}

async function verifyGoogle(request, env) {
  if (!env.GOOGLE_CLIENT_ID) throw Object.assign(new Error('Google OAuth client is not configured'), { status:503 });
  const token = bearer(request);
  if (!token || token === COOKIE_SENTINEL) throw Object.assign(new Error('Missing Google ID token'), { status:401 });
  try {
    const { payload } = await jwtVerify(token, GOOGLE_JWKS, {
      issuer:['https://accounts.google.com', 'accounts.google.com'],
      audience:env.GOOGLE_CLIENT_ID,
    });
    if (!payload?.sub) throw Object.assign(new Error('Google subject is required'), { status:401 });
    return payload;
  } catch (error) {
    if (error?.status) throw error;
    throw Object.assign(new Error('Invalid Google ID token'), { status:401 });
  }
}

export function authConfigured(env) {
  return Boolean(env.GOOGLE_CLIENT_ID);
}

export async function sessionContext(request, env) {
  const direct = bearer(request);
  if (direct && direct !== COOKIE_SENTINEL) {
    throw Object.assign(new Error('Google bearer credentials are accepted only by /auth/session'), { status:401 });
  }
  const raw = cookieValue(request.headers.get('Cookie'));
  return resolveSession(raw, env);
}

export async function handleAuthRoute(request, env) {
  const url = new URL(request.url);

  if (request.method === 'GET' && url.pathname === '/auth/config') {
    return json(
      { client_id:env.GOOGLE_CLIENT_ID || null, configured:authConfigured(env), email_enabled:emailAuthReady(env) },
      authConfigured(env) ? 200 : 503,
    );
  }

  const emailAction=url.pathname.match(/^\/auth\/email\/(register-code|reset-code|register|login|reset)$/)?.[1];
  if(request.method==='POST'&&emailAction){
    requireSameOrigin(request,env);
    try{
      if(!emailAuthReady(env))return json({error:'Email authentication unavailable'},503);
      if(!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))return json({error:'Invalid request'},400);
      const reader=request.body?.getReader();
      if(!reader)return json({error:'Invalid request'},400);
      let bytes=0;const chunks=[];
      for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>8192){await reader.cancel();return json({error:'Invalid request'},413);}chunks.push(value);}
      let input;try{input=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{return json({error:'Invalid request'},400);}
      const result=await executeEmailAuth(emailAction,input,env);
      if(!result.context)return json(result);
      const created=await createSession(result.context,env,{credentialHash:result.credentialHash});
      return withCookie(json(summary(result.context)),sessionCookie(created.rawToken));
    }catch(error){
      const status=[400,401,403,429,503].includes(error?.status)?error.status:503;
      return json({error:status===429?'Try again later':status===400?'Invalid request':status===503?'Email authentication unavailable':'Invalid email or credentials'},status);
    }
  }

  if (request.method === 'POST' && url.pathname === '/auth/session') {
    requireSameOrigin(request, env);
    const direct = bearer(request);
    if (direct && direct !== COOKIE_SENTINEL) {
      const payload = await verifyGoogle(request, env);
      let bootstrapSeed = null;
      if (await ownerBootstrapPending(payload.sub, env)) {
        const [config, applications] = await Promise.all([
          readProtectedRuntimeData(env, 'search-config.json'),
          readProtectedRuntimeData(env, 'applications.json'),
        ]);
        bootstrapSeed = { config, applications };
      }
      const context = await resolveOrProvisionGoogleIdentity(payload, env, { bootstrapSeed });
      const created = await createSession(context, env);
      return withCookie(json(summary(context)), sessionCookie(created.rawToken));
    }
    const raw = cookieValue(request.headers.get('Cookie'));
    try {
      const context = await resolveSession(raw, env);
      return json(summary(context));
    } catch (error) {
      if (error?.status === 401) return withCookie(json({ error:error.message }, 401), clearSessionCookie());
      throw error;
    }
  }

  if (request.method === 'POST' && url.pathname === '/auth/logout') {
    requireSameOrigin(request, env);
    const raw = cookieValue(request.headers.get('Cookie'));
    await revokeSession(raw, env);
    return withCookie(json({ status:'signed-out' }), clearSessionCookie());
  }

  return null;
}

async function currentPreferences(context, env) {
  return effectiveConfig(context, env);
}

export function personalPreferencesChanged(current, next) {
  const currentPersonal = splitLegacyConfig(current).personal;
  const nextPersonal = splitLegacyConfig(next).personal;
  return JSON.stringify(currentPersonal) !== JSON.stringify(nextPersonal);
}

function requireAdmin(context) {
  if (context?.role !== 'ADMIN') throw Object.assign(new Error('ADMIN role required'), { status:403 });
}

async function validateApplicationPayload(input, env, { partial = false } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw Object.assign(new Error('Invalid application payload'), { status:400 });
  }
  if (!partial && !String(input.status || '').trim()) {
    throw Object.assign(new Error('Application status is required'), { status:400 });
  }
  if (Object.hasOwn(input, 'status')) {
    const nomenclatures = (await readNomenclatures(env)).payload;
    const values = nomenclatures?.domains?.application_statuses?.values || [];
    const allowed = new Set(values.filter(item => item.active !== false).map(item => String(item.code)));
    if (!allowed.has(String(input.status))) {
      throw Object.assign(new Error('Unsupported application status'), { status:400 });
    }
  }
  return input;
}

function applicationId(url) {
  const match = url.pathname.match(/^\/applications\/([0-9a-f-]{36})$/i);
  return match ? match[1] : null;
}

function accountStatusMatch(url) {
  const match = url.pathname.match(/^\/admin\/accounts\/([0-9a-f-]{36})\/(deactivate|reactivate)$/i);
  if (!match) return null;
  return { userId:match[1], status:match[2].toLowerCase() === 'deactivate' ? 'DEACTIVATED' : 'ACTIVE' };
}

function accountDeleteMatch(url) {
  return url.pathname.match(/^\/admin\/accounts\/([0-9a-f-]{36})$/i)?.[1] || null;
}

function jobStateMatch(url) {
  return url.pathname.match(/^\/me\/jobs\/([0-9a-f-]{36})\/state$/i)?.[1] || null;
}

function jobSearchQuery(url) {
  return {
    sort:url.searchParams.get('sort'),
    dir:url.searchParams.get('dir'),
    limit:url.searchParams.get('limit'),
    cursor:url.searchParams.get('cursor'),
    q:url.searchParams.get('q'),
    role_family:url.searchParams.getAll('role_family'),
    role_subfamily:url.searchParams.getAll('role_subfamily'),
    work_mode:url.searchParams.getAll('work_mode'),
    contract_type:url.searchParams.getAll('contract_type'),
    freshness_hours:url.searchParams.get('freshness_hours'),
    min_fit:url.searchParams.get('min_fit'),
    include_archived:url.searchParams.get('include_archived'),
    prefetch:url.searchParams.get('prefetch'),
    result_view:url.searchParams.get('result_view'),
    quick:url.searchParams.get('quick'),
    kpi:url.searchParams.get('kpi'),
    empty_modes:url.searchParams.get('empty_modes'),
    empty_role_subfamilies:url.searchParams.get('empty_role_subfamilies'),
    empty_contract_types:url.searchParams.get('empty_contract_types'),
    count_only:url.searchParams.get('count_only'),
    as_of:url.searchParams.get('as_of'),
    count_basis:url.searchParams.get('count_basis'),
  };
}

// Mapping is written before invoking the heavy path. A dispatch error means
// unknown, never assert that no run was started after an ambiguous transport failure.
export async function trackedRefresh(context, env, invoke, {
  begin=beginRefreshRequest, finish=finishRefreshRequest,
}={}) {
  const id=await begin(context,'manual',env);
  let result;
  try {
    result=await invoke();
  } catch (error) {
    const mapping=await finish(context,id,{outcome:'DISPATCH_UNKNOWN',reason:'DISPATCH_ERROR'},env);
    return {...mapping,error:'Retrieve dispatch could not be confirmed',http_status:503};
  }
  const mapping=await finish(context,id,result,env);
  return context.role==='ADMIN' ? {...result,...mapping} : mapping;
}

export async function handleAuthenticatedRoute(request, env, context) {
  const url = new URL(request.url);

  if (request.method === 'GET' && url.pathname === '/me') {
    return json(summary(context));
  }

  if (request.method === 'DELETE' && url.pathname === '/me/account') {
    requireSameOrigin(request, env);
    const result = await deleteOwnAccount(context, env);
    return withCookie(json(result), clearSessionCookie());
  }

  if (request.method === 'GET' && url.pathname === '/me/preferences') {
    return json(await currentPreferences(context, env));
  }

  if (request.method === 'PUT' && url.pathname === '/me/preferences') {
    requireSameOrigin(request, env);
    const raw = await request.json();
    for (const key of Object.keys(raw || {})) {
      if (SYSTEM_PATCH_KEYS.has(key)) throw Object.assign(new Error('System collection settings are ADMIN-owned'), { status:403 });
    }
    const nomenclatures = (await readNomenclatures(env)).payload;
    const patch = validateUserConfigPatch(raw, nomenclatures);
    const current = await currentPreferences(context, env);
    const next = validateEffectiveSearchConfig(
      applyUserConfigPatch(structuredClone(current), patch),
      nomenclatures,
    );
    assertFitWeightStepForSave(current.fit_config,next.fit_config);
    const changed = personalPreferencesChanged(current, next);
    if (changed) await savePreferences(context, next, env);
    return json({ status:'saved', changed, preferences:next });
  }

  if (url.pathname === '/me/ui-preferences' && env.APP_ENV==='dev') {
    const owner={user_id:String(context.user_id).toLowerCase(),profile_id:String(context.profile_id).toLowerCase()};
    if(request.method==='GET'){
      const result=await readDisplayPreferences(context,env);
      return json({schema_version:'1.0',...owner,...result,display:result.display===null?null:normalizeDisplayPreferences(result.display)});
    }
    if(request.method==='PUT'){
      requireSameOrigin(request,env);
      const raw=await request.text();
      if(raw.length>16000)throw Object.assign(new Error('Display preferences too large'),{status:413});
      let body;try{body=JSON.parse(raw);}catch{throw Object.assign(new Error('Invalid display preferences JSON'),{status:400});}
      if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).sort().join(',')!=='display,expected_profile_id,expected_search_profile_id,expected_user_id')
        throw Object.assign(new Error('Invalid display preferences envelope'),{status:400});
      assertJobStateOwner(context,body);
      const display=validateDisplayPreferences(body.display);
      const result=await saveDisplayPreferences(context,body.expected_search_profile_id,display,env);
      return json({schema_version:'1.0',...owner,...result});
    }
    return json({error:'Method not allowed'},405);
  }

  if (request.method === 'POST' && url.pathname === '/me/refresh') {
    requireSameOrigin(request, env);
    if (await devPurgeActive(env)) throw Object.assign(new Error('DEV DB Purge in progress'),{status:409});
    const manual = String(env.APP_ENV || '').toLowerCase()==='dev' && url.searchParams.get('intent') === 'manual';
    const result = manual
      ? await trackedRefresh(context,env,()=>userRefresh(context,env,{intent:'manual'}))
      : await userRefresh(context, env);
    const status = ['STARTED_RUN','JOINED_EXISTING_RUN'].includes(result.outcome) ? 202 : 200;
    return json(result, result.http_status || status);
  }

  if (request.method === 'GET' && /^\/me\/refresh\/[^/]+$/.test(url.pathname)
      && String(env.APP_ENV || '').toLowerCase()==='dev') {
    return json(await refreshRequestStatus(context,url.pathname.split('/').at(-1),env));
  }

  if (request.method === 'POST' && url.pathname === '/me/evaluation/model/advance') {
    requireSameOrigin(request, env);
    const nomenclatures = (await readNomenclatures(env)).payload;
    return json(await advancePreparedTenantModel(context,nomenclatures,env));
  }

  if (request.method === 'POST' && url.pathname === '/me/evaluation/advance') {
    requireSameOrigin(request, env);
    const nomenclatures = (await readNomenclatures(env)).payload;
    return json(await advanceProfileEvaluation(context,nomenclatures,env,
      {scanCursor:url.searchParams.get('scan_cursor')}));
  }

  if (request.method === 'GET' && url.pathname === '/me/private-feed' && env.APP_ENV==='dev') {
    return json(await privateFeed(context,env));
  }

  if (request.method === 'GET' && url.pathname === '/me/jobs') {
    const nomenclatures = (await readNomenclatures(env)).payload;
    const query=jobSearchQuery(url);
    if(query.sort)return json(await listGlobalProfileJobs(context,nomenclatures,query,env));
    return json(await listProfileJobs(
      context,
      null,
      nomenclatures,
      jobSearchQuery(url),
      env,
    ));
  }

  if (request.method === 'GET' && url.pathname === '/me/navigation-counts') {
    return json(await navigationCounts(context,env));
  }
  if (request.method === 'GET' && url.pathname === '/me/collection-freshness') {
    return json(await collectionFreshness(env));
  }
  if (request.method === 'GET' && url.pathname === '/me/application-statuses') {
    const {payload}=await readNomenclatures(env);
    const values=payload.domains.application_statuses.values.filter(item=>item.active!==false).map(({code,label,sort_order})=>({code,label,sort_order}));
    return json({schema_version:'1.0',values});
  }
  if (request.method === 'GET' && url.pathname === '/applications') {
    return json(await listApplications(context, env));
  }

  if (request.method === 'GET' && url.pathname === '/data/run-history.json') {
    requireAdmin(context);
    return json(await operationalHistory(context, env));
  }

  if (request.method === 'POST' && url.pathname === '/applications') {
    requireSameOrigin(request, env);
    const input = await validateApplicationPayload(await request.json(), env);
    return json(await createApplication(context, input, env), 201);
  }

  const appId = applicationId(url);
  if (appId && request.method === 'PUT') {
    requireSameOrigin(request, env);
    const input = await validateApplicationPayload(await request.json(), env, { partial:true });
    return json(await updateApplication(context, appId, input, env));
  }
  if (appId && request.method === 'DELETE') {
    requireSameOrigin(request, env);
    await deleteApplication(context, appId, env);
    return json({ status:'deleted' });
  }

  const jobId = jobStateMatch(url);
  if (jobId && request.method === 'PUT') {
    requireSameOrigin(request, env);
    const patch=await request.json();assertJobStateOwner(context,patch);
    return json(await setJobState(context, jobId, patch, env));
  }

  if (request.method === 'GET' && url.pathname === '/admin/accounts') {
    requireAdmin(context);
    return json({ accounts:await listAccounts(context, env) });
  }

  const statusChange = accountStatusMatch(url);
  if (statusChange && request.method === 'POST') {
    requireSameOrigin(request, env);
    requireAdmin(context);
    return json(await setAccountStatus(context, statusChange.userId, statusChange.status, env));
  }

  const deleteUserId = accountDeleteMatch(url);
  if (deleteUserId && request.method === 'DELETE') {
    requireSameOrigin(request, env);
    requireAdmin(context);
    return json(await deleteAccount(context, deleteUserId, env));
  }

  if (request.method === 'GET' && url.pathname === '/admin/coverage') {
    requireAdmin(context);
    return json(await adminCoverageSnapshot(context, env));
  }

  if (request.method === 'GET' && url.pathname === '/admin/capacity') {
    requireAdmin(context);
    return json(await capacityStatus(context, env));
  }

  if (request.method === 'PUT' && url.pathname === '/admin/capacity') {
    requireSameOrigin(request, env);
    requireAdmin(context);
    return json({ status:'saved', policy:await saveCapacityPolicy(context, await request.json(), env) });
  }

  if (request.method === 'GET' && url.pathname === '/admin/scheduler') {
    requireAdmin(context);
    return json({ scheduler:await schedulerConfig(context, env) });
  }

  if (request.method === 'PUT' && url.pathname === '/admin/scheduler') {
    requireSameOrigin(request, env);
    requireAdmin(context);
    return json({ status:'saved', scheduler:await saveSchedulerConfig(context, await request.json(), env) });
  }

  if (request.method === 'POST' && url.pathname === '/admin/db-purge') {
    requireSameOrigin(request, env);
    requireAdmin(context);
    return json(await adminDbPurge(context,env,await request.json()));
  }

  if (request.method === 'POST' && url.pathname === '/admin/refresh') {
    requireSameOrigin(request, env);
    requireAdmin(context);
    if (await devPurgeActive(env)) throw Object.assign(new Error('DEV DB Purge in progress'),{status:409});
    const manual = String(env.APP_ENV || '').toLowerCase()==='dev' && url.searchParams.get('intent') === 'manual';
    const result = manual
      ? await trackedRefresh(context,env,()=>adminRefresh(context,env,{intent:'manual'}))
      : await adminRefresh(context, env);
    const status = ['STARTED_RUN','JOINED_EXISTING_RUN'].includes(result.outcome) ? 202 : 200;
    return json(result, result.http_status || status);
  }

  if (request.method === 'GET' && url.pathname === '/admin/collection-policy') {
    requireAdmin(context);
    return json({ policy:await readCollectionPolicy(env) });
  }

  if (request.method === 'PUT' && url.pathname === '/admin/collection-policy') {
    requireSameOrigin(request, env);
    requireAdmin(context);
    return json({ status:'saved', policy:await saveCollectionPolicy(context, await request.json(), env) });
  }

  return null;
}