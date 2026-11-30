// Product runtime binding; separate from destructive DEV maintenance authorization.
const LEGACY = Object.freeze({project:'jscc-dev',bucket:'jscc-dev-runtime-828902654738',job:'jscc-search-dev',region:'europe-west1'});
const KEYS = ['bucket','job','project','region'];
const denied = () => Object.assign(new Error('DEV installation identity mismatch'), {status:503});

export function devProductRuntime(env = {}) {
  if (env.APP_ENV !== 'dev' || env.JSCC_RUNTIME_BACKEND !== 'gcp') return false;
  const raw = env.JSCC_DEV_INSTALLATION;
  if (raw === undefined) {
    // Preserve the currently deployed contract; alternate installations never fall back.
    if (env.GCP_PROJECT_ID === LEGACY.project) return true;
    throw denied();
  }
  let expected;
  try { expected = JSON.parse(raw); } catch { throw denied(); }
  if (!expected || typeof expected !== 'object' || Array.isArray(expected)
      || Object.keys(expected).sort().join(',') !== KEYS.join(',')
      || KEYS.some(key => typeof expected[key] !== 'string' || !expected[key] || expected[key].trim() !== expected[key])
      || ['jscc-prod','jscc-test'].includes(expected.project)
      || expected.project !== env.GCP_PROJECT_ID
      || expected.bucket !== env.GCP_RUNTIME_BUCKET
      || expected.job !== env.GCP_SEARCH_JOB
      || expected.region !== env.GCP_REGION) throw denied();
  return true;
}
