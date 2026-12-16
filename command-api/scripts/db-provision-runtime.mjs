import { getMigrationPool, closeMigrationPool } from '../src/db/pool.js';
import { databaseConfig, devTestSharedDbRoleAllowed } from '../src/db/config.js';

import { PERSONAL_TABLES,privateSchemaLifecycleEnabled } from '../src/db/personal-table-registry.js';

const TABLES = Object.freeze([
  ...PERSONAL_TABLES,
  'tenants',
  'app_user',
  'user_identity',
  'email_password_credential',
  'email_auth_challenge',
  'email_auth_rate_limit',
  'profile',
  'user_session',
  'collection_policy',
  'system_bootstrap',
  'account_capacity_policy',
  'account_deletion_audit',
  'canonical_jobs',
  'source_postings',
  'search_runs',
  'source_run_results',
  'coverage_scope_state',
  'scheduler_config',
  'scheduler_state',
]);

function roleFromRuntimeUrl(env) {
  const config = databaseConfig(env);
  const parsed = new URL(config.connectionString);
  const role = decodeURIComponent(parsed.username || '').trim();
  if (!role) throw new Error('Runtime database role is missing from NILE_DATABASE_URL');
  return role;
}

export async function provisionRuntimeRole(env = process.env, { db } = {}) {
  const runtimeRole = roleFromRuntimeUrl(env);
  const activeTables=privateSchemaLifecycleEnabled(env)?[...TABLES,'private_source_posting']:TABLES;
  if (devTestSharedDbRoleAllowed(env)) {
    return {
      status:'skipped',
      mode:'dev_test_shared_role_exception',
      runtime_role:runtimeRole,
      tables:activeTables.length,
    };
  }

  const migrationDb = db || getMigrationPool(env);
  const roleResult = await migrationDb.query(
    'SELECT quote_ident($1) AS ident, EXISTS(SELECT 1 FROM pg_roles WHERE rolname=$1) AS exists',
    [runtimeRole],
  );
  if (!roleResult.rows?.[0]?.exists) throw new Error('Runtime database role does not exist');
  const roleIdent = roleResult.rows[0].ident;

  const databaseResult = await migrationDb.query('SELECT quote_ident(current_database()) AS ident');
  const databaseIdent = databaseResult.rows?.[0]?.ident;
  if (!databaseIdent) throw new Error('Database identity could not be resolved');

  await migrationDb.query(`REVOKE CREATE ON SCHEMA public FROM ${roleIdent}`);
  await migrationDb.query(`REVOKE CREATE ON DATABASE ${databaseIdent} FROM ${roleIdent}`);
  await migrationDb.query(`REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM ${roleIdent}`);
  await migrationDb.query(`REVOKE ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA public FROM ${roleIdent}`);
  await migrationDb.query(`GRANT USAGE ON SCHEMA public TO ${roleIdent}`);

  const tables = activeTables.map(name => `public."${name}"`).join(', ');
  await migrationDb.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE ${tables} TO ${roleIdent}`);

  return { status:'ok', mode:'strict', runtime_role:runtimeRole, tables:activeTables.length };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    process.stdout.write(`${JSON.stringify(await provisionRuntimeRole())}\n`);
  } finally {
    await closeMigrationPool();
  }
}