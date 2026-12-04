import { createStorageClient } from "../lib/sanity/client.js";

// Dismisses open email status proposals whose job has moved since they were
// made (the job's current stage differs from the proposal's currentStage), with
// dismissedReason "superseded". Each write is guarded by the proposal's
// revision; a proposal decided meanwhile is skipped. Safe to run again.
// node --env-file=.env.local scripts/dismiss-superseded-email-proposals.mjs [--dry-run]
const dryRun = process.argv.includes("--dry-run");
const client = createStorageClient();
const proposals = await client.fetch(`*[_type == "statusProposal" && state == "open"]{_id, _rev, jobId, currentStage, company, role, proposedStage}`);
const jobs = await client.fetch(`*[_type == "job" && (legacyId in $ids || _id in $ids)]{"id": coalesce(legacyId, _id), stage}`, { ids: [...new Set(proposals.map(p => p.jobId).filter(Boolean))] });
const stages = new Map(jobs.map(job => [job.id, job.stage || "new"]));
const stale = proposals.filter(p => p.currentStage && stages.has(p.jobId) && stages.get(p.jobId) !== p.currentStage);
for (const p of stale) console.log(`${dryRun ? "Would dismiss" : "Dismissing"} ${p._id}: ${p.company} / ${p.role}, ${p.currentStage} -> ${p.proposedStage} (job is now ${stages.get(p.jobId)})`);
if (!dryRun && stale.length) {
  const now = new Date().toISOString();
  let skipped = 0;
  for (const p of stale) {
    try { await client.patch(p._id).ifRevisionId(p._rev).set({ state: "dismissed", decidedAt: now, appliedFromStage: null, dismissedReason: "superseded" }).commit(); }
    catch (error) { if (error?.statusCode !== 409) throw error; skipped++; }
  }
  console.log(`Dismissed ${stale.length - skipped} superseded proposal(s); ${skipped} changed meanwhile and were skipped.`);
} else console.log(`${stale.length} open proposal(s) ${dryRun ? "would be " : ""}superseded of ${proposals.length} open.`);
