import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getMigrationPool } from './pool.js';

const DEFAULT_DIR = fileURLToPath(new URL('../../migrations/', import.meta.url));
const FILE_RE = /^(\d{3,})_([a-z0-9][a-z0-9_-]*)\.sql$/;

export function migrationChecksum(sql) { return createHash('sha256').update(sql, 'utf8').digest('hex'); }

export async function loadMigrations(dir = DEFAULT_DIR) {
  const names = (await readdir(dir)).filter(name => FILE_RE.test(name)).sort((a,b)=>{const x=BigInt(a.match(FILE_RE)[1]),y=BigInt(b.match(FILE_RE)[1]);return x<y?-1:x>y?1:0;});
  if (!names.length) throw new Error('No database migrations found');
  const seen = new Set();
  const migrations = [];
  for (const name of names) {
    const [,version] = name.match(FILE_RE);
    if (version !== String(migrations.length + 1).padStart(3, '0')) throw new Error('Migration sequence gap or noncanonical version: '+name);
    if (seen.has(version)) throw new Error(`Duplicate migration version ${version}`);
    seen.add(version);
    const sql = await readFile(resolve(dir, name), 'utf8');
    migrations.push({ version, name, sql, checksum:migrationChecksum(sql) });
  }
  return migrations;
}

async function appliedMigrations(db) {
  const exists = await db.query(`SELECT to_regclass('public.schema_migrations') AS table_name`);
  if (!exists.rows?.[0]?.table_name) return new Map();
  const result = await db.query('SELECT version, name, checksum FROM schema_migrations ORDER BY version');
  return new Map(result.rows.map(row => [String(row.version), {name:String(row.name),checksum:String(row.checksum)}]));
}

export async function migrate({ env = process.env, db = getMigrationPool(env), dir = DEFAULT_DIR } = {}) {
  const migrations = await loadMigrations(dir);
  const client = await db.connect();
  const executed = [];
  let discard = false;
  try {
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('jscc-schema-migrate'))`);
    const applied = await appliedMigrations(client);
    const prefix=migrations.slice(0,applied.size);
    if(prefix.length!==applied.size||prefix.some(m=>!applied.has(m.version))) throw new Error('Migration ledger is not a known contiguous prefix');
    for (const migration of migrations) {
      const existing = applied.get(migration.version);
      if (existing) {
        if (existing.name !== migration.name || existing.checksum !== migration.checksum) throw new Error(`Migration checksum mismatch for ${migration.name}`);
        continue;
      }
      await client.query(migration.sql);
      await client.query(
        'INSERT INTO schema_migrations(version, name, checksum) VALUES ($1, $2, $3)',
        [migration.version, migration.name, migration.checksum],
      );
      executed.push(migration.name);
    }
    await client.query('COMMIT');
    return { applied:executed, current:migrations.at(-1).version };
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { discard = true; }
    throw error;
  } finally {
    if (discard) client.release(true);
    else client.release();
  }
}

 // Separate opt-in DEV schema inventory. Generic migrations intentionally stop at 017.
 export async function loadPrivate018Inventory(){
   const base=await loadMigrations();
   if(base.length!==17||base[16].name!=='017_email_auth.sql')throw Error('PRIVATE018_BASE_INVENTORY_DENIED');
   const name='018_private_source_posting.sql';
   const sql=await readFile(new URL('../../migration-candidates/'+name,import.meta.url),'utf8');
   return [...base,{version:'018',name,sql,checksum:migrationChecksum(sql)}];
 }
