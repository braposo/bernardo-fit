import { AbortTaskRunError, idempotencyKeys, metadata, schedules, task, tasks } from '@trigger.dev/sdk';
import { eligibleLinkCheckIds, executeLinkCheck, summariseLinkChecks } from '../../lib/link-check-work.js';
import { hasKV } from '../../lib/kv.js';

const MAX_ATTEMPTS = 3;

// One role. A single queue slot keeps requests to any one site gentle; rate
// limits and outages are retried with Trigger's backoff, and only the last
// attempt records them.
export const jobLinkCheckTask = task({
  id: 'job-link-check',
  maxDuration: 180,
  retry: { maxAttempts: MAX_ATTEMPTS, minTimeoutInMs: 60_000, maxTimeoutInMs: 600_000, factor: 4, randomize: true },
  queue: { concurrencyLimit: 1 },
  run: async (payload: { jobId: string }, { ctx }) => {
    if (!hasKV) throw new AbortTaskRunError('KV is required by persistent workers.');
    metadata.set('phase', 'checking-links');
    const result = await executeLinkCheck(payload.jobId, { retryTransient: ctx.attempt.number < MAX_ATTEMPTS });
    metadata.set('phase', result.outcome);
    return result;
  },
});

export const jobLinkSweepTask = task({
  id: 'job-link-sweep',
  maxDuration: 600,
  retry: { maxAttempts: 2 },
  queue: { concurrencyLimit: 1 },
  run: async (_payload: {}, { ctx }) => {
    if (!hasKV) throw new AbortTaskRunError('KV is required by persistent workers.');
    const ids: string[] = await eligibleLinkCheckIds();
    metadata.set('phase', 'checking-links');
    const results = [];
    for (let offset = 0; offset < ids.length; offset += 500) {
      const batch = await jobLinkCheckTask.batchTriggerAndWait(await Promise.all(ids.slice(offset, offset + 500).map(async jobId => ({
        payload: { jobId },
        options: { idempotencyKey: await idempotencyKeys.create(['job-link-check', ctx.run.id, jobId], { scope: 'global' }) },
      }))));
      results.push(...batch.runs.map((run, i) => run.ok ? run.output : { outcome: 'failed', jobId: ids[offset + i] }));
    }
    metadata.set('phase', 'completed');
    return summariseLinkChecks(results);
  },
});

// Daily, from the hosted Production worker only.
export const jobLinkCheckSchedule = schedules.task({
  id: 'job-link-check-schedule',
  cron: { pattern: '30 7 * * *', timezone: 'Europe/London', environments: ['PRODUCTION'] },
  maxDuration: 60,
  run: async (payload) => {
    const date = payload.timestamp.toISOString().slice(0, 10);
    const run = await tasks.trigger('job-link-sweep', {}, {
      idempotencyKey: await idempotencyKeys.create(['job-link-sweep', date], { scope: 'global' }), idempotencyKeyTTL: '30d',
    });
    return { date, runId: run.id };
  },
});
