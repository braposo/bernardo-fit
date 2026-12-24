// Applies a link check to a role. Only roles still at New or Reviewing are
// checked or changed; a role that moved on while its pages were being read is
// left alone. A closed role moves to Expired and is archived. Nothing is deleted.
import { getJob, listJobs, mutateJob } from './store.js';
import { checkJobLink } from './link-check.js';
import { supersedeOpenProposals } from './status-proposals.js';
import { appendAudit, auditEvent } from './job-audit.js';

export const CHECKED_STAGES = ['new', 'reviewing'];
export const linkCheckEligible = job => !!job && !job.archived && CHECKED_STAGES.includes(job.stage);
export const eligibleLinkCheckIds = async () => (await listJobs()).filter(linkCheckEligible).map(job => job.id);

// retryTransient: a worker with attempts left throws instead of recording a
// temporary failure, so Trigger can try again later.
export async function executeLinkCheck(jobId, { fetchPage, now = new Date(), retryTransient = false, check = checkJobLink } = {}) {
  const job = await getJob(jobId);
  if (!linkCheckEligible(job)) return { outcome: 'skipped', jobId };
  const result = await check(job, { ...(fetchPage ? { fetchPage } : {}), now });
  if (result.transient && retryTransient) throw Object.assign(new Error(result.reason), { retryable: true });

  let expired = false, applied = false;
  const saved = await mutateJob(jobId, current => {
    expired = applied = false;
    // The role moved on, or its links changed, while we were reading.
    if (!linkCheckEligible(current) || current.sourceUrl !== job.sourceUrl ||
        (current.applicationUrlSource === 'manual') !== (job.applicationUrlSource === 'manual') ||
        (current.applicationUrlSource === 'manual' && current.applicationUrl !== job.applicationUrl)) return undefined;
    applied = true;
    // A role restored after a check expired it stays: that was a decision.
    const restored = !!current.linkCheck?.expired;
    expired = result.status === 'closed' && !restored;
    // A check that learned nothing keeps the link found before.
    const keep = !result.applicationUrl && result.status !== 'open' && current.applicationUrl;
    const manual = current.applicationUrlSource === 'manual';
    return {
      applicationUrl: keep || manual ? current.applicationUrl : result.applicationUrl,
      applicationUrlSource: keep || manual ? current.applicationUrlSource : result.urlSource,
      linkCheck: {
        status: result.status,
        reason: restored && result.status === 'closed' ? `${result.reason}. Kept because you restored it.` : result.reason,
        apply: result.apply,
        checkedAt: now.toISOString(),
        // This listing link has answered before, so a later removal is evidence.
        seenOpen: !!(current.linkCheck?.seenOpen || result.listingOpen),
        expired: expired || restored,
      },
      ...(expired ? { stage: 'expired', closed: true, archived: true } : {}),
    };
  });
  if (!saved || !applied) return { outcome: 'skipped', jobId };
  if (expired) {
    await supersedeOpenProposals(jobId, { now });
    try { await appendAudit('job', jobId, auditEvent('link.expired', 'Posting closed: moved to Expired and archived', result.reason)); }
    catch { console.warn('Expired a closed role; its audit entry could not be written.'); }
  }
  return { outcome: expired ? 'expired' : result.status, jobId, reason: result.reason };
}

export function summariseLinkChecks(results) {
  const counts = { checked: 0, open: 0, expired: 0, inconclusive: 0, closed: 0, skipped: 0, failed: 0 };
  for (const result of results) {
    counts[result.outcome] = (counts[result.outcome] || 0) + 1;
    if (result.outcome !== 'skipped') counts.checked++;
  }
  return counts;
}
