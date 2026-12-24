// A Vercel preview with no content storage of its own runs on sample data only.
// It must not be able to read or change real records, so the credentials it
// could use are removed here, before anything else reads them. Sample records
// live under their own Redis prefix, or in memory when there is no Redis.
export const SAMPLE_NAMESPACE = 'preview-sample-links';
export const SAMPLE_SECRET = 'sample';

export function applySampleMode(env = process.env) {
  if (env.VERCEL_ENV !== 'preview' || env.SANITY_CONTENT_ENABLED === '1') return false;
  for (const name of Object.keys(env)) {
    if (/^(SANITY_|TRIGGER_|ADMIN_CHAT_|JSEARCH_)|^(TYPESAFE_API_KEY|EMAIL_ROUTINE_SECRET|PUBLIC_RUN_SECRET)$/.test(name)) delete env[name];
  }
  env.KV_NAMESPACE = SAMPLE_NAMESPACE;
  // A preview-only passcode: the real admin secret is never needed here.
  env.ADMIN_SECRET = SAMPLE_SECRET;
  return true;
}

export const sampleMode = applySampleMode();
