// Fresh, isolated DEV only. Never invoke the disabled legacy db:migrate entrypoint.
import { databaseConfig, migrationDatabaseConfig } from '../src/db/config.js';
import { getPool, getMigrationPool, closePool, closeMigrationPool } from '../src/db/pool.js';
import { migrate, loadMigrations } from '../src/db/migrations.js';
import { provisionRuntimeRole } from './db-provision-runtime.mjs';
import { runtimePrivilegeReadiness } from '../src/db/privilege-readiness.js';
import { databaseReadiness } from '../src/db/readiness.js';

const blocked = new Set(['jscc-dev','jscc-shared','jscc-test','jscc-prod']);
async function main(env) {
  const project = env.GCP_PROJECT_ID;
  if (env.APP_ENV !== 'dev' || !project || blocked.has(project)
      || env.JSCC_STANDALONE_DB_BOOTSTRAP !== 'FRESH_DEV_DB:' + project
      || env.JSCC_ALLOW_DEV_TEST_SHARED_DB_ROLE !== 'false'
      || !/^[a-f0-9]{40}$/.test(env.SOURCE_SHA || '')) throw new Error('Fresh DEV bootstrap refused');
  // Confirm actual execution project, not just caller-provided environment.
  const response = await fetch('http://metadata.google.internal/computeMetadata/v1/project/project-id', {
    headers:{'Metadata-Flavor':'Google'}, signal:AbortSignal.timeout(5000)
  });
  if (!response.ok || (await response.text()).trim() !== project) throw new Error('Execution project mismatch');
  const runtime = databaseConfig(env), migration = migrationDatabaseConfig(env);
  const a = new URL(runtime.connectionString), b = new URL(migration.connectionString);
  if (a.hostname !== env.JSCC_EXPECTED_DB_HOST || b.hostname !== a.hostname
      || (a.port || '5432') !== (b.port || '5432')
      || decodeURIComponent(a.username) === decodeURIComponent(b.username))
    throw new Error('Isolated database principal/host binding mismatch');
  const db = getMigrationPool(env);
  const identity = await db.query('SELECT current_database() AS name, current_user AS role');
  if (identity.rows[0]?.name !== 'jobsearch_dev') throw new Error('DB name mismatch');
  const runtimeIdentity = await getPool(env).query('SELECT current_database() AS name, current_user AS role');
  if (runtimeIdentity.rows[0]?.name !== identity.rows[0]?.name
      || runtimeIdentity.rows[0]?.role === identity.rows[0]?.role) throw new Error('Runtime identity mismatch');
  const existing = await db.query("SELECT tablename FROM pg_catalog.pg_tables WHERE schemaname='public' AND tablename <> 'tenants'");
  if (existing.rows.length) throw new Error('Database is not fresh; refusing bootstrap or resume');
  const tenants = await db.query("SELECT to_regclass('public.tenants') AS name");
  if (tenants.rows[0]?.name) {
    const rows = await db.query('SELECT EXISTS(SELECT 1 FROM public.tenants) AS populated');
    if (rows.rows[0]?.populated !== false) throw new Error('Existing tenants; refusing bootstrap');
  }
  const result = await migrate({env,db});
  await provisionRuntimeRole(env,{db});
  const ready = await databaseReadiness(env);
  const privilege = await runtimePrivilegeReadiness(env);
  const expected = await loadMigrations();
  if (ready.status !== 'ok' || privilege.mode !== 'strict'
      || result.current !== expected.at(-1).version) throw new Error('Bootstrap readback failed');
  console.log(JSON.stringify({status:'ok',migrations:result.applied.length,current:result.current,privilege:'strict'}));
}
try { await main(process.env); }
catch { console.error('STANDALONE_DB_BOOTSTRAP_REFUSED_OR_FAILED'); process.exitCode=86; }
finally { await Promise.allSettled([closePool(), closeMigrationPool()]); }
