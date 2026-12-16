export const PERSONAL_TABLE_REGISTRY_VERSION = 2;
export const PERSONAL_TABLES = Object.freeze([
  'candidate_profile',
  'search_profile',
  'search_profile_preferences',
  'profile_preferences',
  'profile_job_state',
  'profile_job_evaluation',
  'applications',
  'profile_notes',
  'profile_ui_preferences',
  'refresh_requests',
  'profile_job_count_snapshots',
  'profile_job_model_build',
  'profile_job_read_model',
  'profile_job_model_pointer',
]);

export function privateSchemaLifecycleEnabled(env={}){
 return env.APP_ENV==='dev'&&env.JSCC_PRIVATE_SCHEMA_LIFECYCLE_ENABLED==='true';
}
export function personalTablesForEnvironment(env={}){
 return privateSchemaLifecycleEnabled(env)?Object.freeze([...PERSONAL_TABLES,'private_source_posting']):PERSONAL_TABLES;
}
