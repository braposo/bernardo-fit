import { sampleMode } from "../../lib/sample-mode.js";
import { ensureSampleData } from "../../lib/sample-data.js";
import { linkCheckEligible } from "../../lib/link-check-work.js";
import { withSettingsHandler } from "../../lib/sanity/settings-handler.js";
import { requireAdmin, makeViewToken } from "../../lib/admin.js";
import {
  listJobs,
  getJob,
  mutateJob,
  saveJob,
  deleteJob,
  findExistingJob,
  findUnlinkedReportIds,
  getStats,
  JOB_STAGES,
  ARCHIVE_ON_STAGE,
  getReportSources,
  hashJD,
} from "../../lib/store.js";
import { jobSummary, jobDetail, matchesSearch } from "../../lib/job-view.js";
import { MODELS, MODEL_LABELS } from "../../lib/models.js";
import { deleteCoverArtifacts, getActiveCoverArtifact } from "../../lib/cover-artifacts.js";
import { deleteScreenArtifacts, getActiveBrief, getActiveResearch } from "../../lib/screen-artifacts.js";
import { deleteTaskResults } from "../../lib/task-results.js";
import { coverDispatchEnabled, screenDispatchEnabled } from "../../lib/task-policy.js";
import { getActiveRuns } from "../../lib/run-receipts.js";
import { appendAudit, auditEvent } from "../../lib/job-audit.js";
import { getJobHistory } from "../../lib/job-history.js";
import { readJobUsage } from "../../lib/usage.js";
import { jevEnabled } from "../../lib/jev.js";
import { getApplicationCvSummaries } from "../../lib/application-cv-store.js";
import { applicationCvFields, generalCvFields } from "../../lib/application-cv-view.js";
import { listFilteredJobs, countFilteredJobs, moveFilteredJob, clearFilteredJobs, filteredJobRetentionDays } from "../../lib/filtered-jobs.js";
import { startMovedJobCompletion } from "../../lib/filtered-job-enrich.js";
import { addLinkedInJob } from "../../lib/linkedin-link.js";
import { reviewReasonOptions } from "../../lib/review-decisions.js";
import { updateJobFromBody, cvFields, cvWriteFields } from "../../lib/job-update.js";
import { openProposals, openProposalItems } from "../../lib/status-proposals.js";
import { routineHandler, listProposalsResponse, proposalAction } from "../../lib/handlers/status-proposals.js";
import { pipelineOverviewResponse } from "../../lib/pipeline-overview.js";
import { jobJourneyResponse } from "../../lib/job-journey.js";

// GET    /api/admin/jobs              -> { jobs, stages }   (jobs carry .stats)
// GET    /api/admin/jobs?filtered=1   -> { filtered, listedAt } (screened out, not moved or cleared)
// GET    /api/admin/jobs?id=abc&journey=1 -> one role's stage timeline (lib/job-journey.js)
// GET    /api/admin/jobs?overview=1&range=7|14|30|90 -> pipeline insights (lib/pipeline-overview.js)
// GET    /api/admin/jobs?reviewReasons=1 -> { advance, drop } (published quick picks, then learned ones)
// GET    /api/admin/jobs?emailProposals=1 -> { items } (open email status proposals with their job, newest first)
// GET    /api/admin/jobs?proposals=1  -> { proposals } (email status proposals; lib/handlers/status-proposals.js)
// POST   /api/admin/jobs              -> create one, or { action: "import" }
// POST   { action: "add-linkedin", url } -> { job } added at New (details, fit score and summary follow
//                                        in the background), or { existing } when the posting is already a role
// POST   { action: "apply-proposal" | "dismiss-proposal" | "timeline-add" | "timeline-edit" | "timeline-remove" }
// PATCH  /api/admin/jobs?id=abc       -> partial update (stage, notes, fitReportId, ...); leaving New
//                                        records a reviewDecision, with optional decision { reasons, note }
// DELETE /api/admin/jobs?id=abc       -> remove
// ?routine=match|proposal is the daily email routine's endpoint, with its own secret.

async function handler(req, res) {
  if (!requireAdmin(req, res)) return;
  res.setHeader("Cache-Control", "private, no-store");

  try {
    if (sampleMode) await ensureSampleData();
    if (req.method === "GET") {
      if (req.query?.overview === "1") return res.status(200).json(await pipelineOverviewResponse(req.query));
      if (req.query?.reviewReasons === "1") return res.status(200).json(await reviewReasonOptions());
      // Archived jobs too: an email can concern a closed role.
      if (req.query?.emailProposals === "1") {
        const [proposals, jobs] = await Promise.all([openProposals(), listJobs({ includeArchived: true })]);
        return res.status(200).json({ items: openProposalItems(proposals, jobs) });
      }
      if (req.query?.proposals === "1") return res.status(200).json(await listProposalsResponse(req.query));
      if (req.query?.filtered === "1") {
        const listedAt = new Date().toISOString();
        return res.status(200).json({ filtered: await listFilteredJobs(), retentionDays: filteredJobRetentionDays(), listedAt });
      }
      if (req.query?.id) {
        const job = await getJob(req.query.id);
        if (!job) return res.status(404).json({ error: "Job not found" });
        if (req.query.journey === "1") return res.status(200).json(await jobJourneyResponse(job));
        if (req.query.activity === "1") {
          const offset = Math.max(0, Math.floor(Number(req.query.offset) || 0));
          const snapshot = Math.min(Date.now(), Number(req.query.snapshot) || Date.now());
          if (!Number.isSafeInteger(offset) || offset > 100000 || !Number.isFinite(snapshot) || snapshot < 0) return res.status(400).json({ error: "Invalid activity page" });
          const reportIds = [...new Set([...(job.auditReportIds || []), job.fitReportId].filter(Boolean))];
          const [audit, usage, stats] = await Promise.all([getJobHistory(job, { offset, snapshot }), readJobUsage(job.id, reportIds), getStats(reportIds)]);
          const totals = Object.values(stats).reduce((sum, row) => ({ view: sum.view + row.view, copy_link: sum.copy_link + row.copy_link, cv_download: sum.cv_download + row.cv_download }), { view: 0, copy_link: 0, cv_download: 0 });
          return res.status(200).json({ ...audit, usage, stats: totals });
        }
        const sources = await getReportSources([job.fitReportId]);
        const source = sources[job.fitReportId];
        return res.status(200).json({ job: { ...jobDetail(job), ...await cvFields(job),
          jd: source ? { was: source.length, now: job.jobDescription.length, stale: hashJD(job.jobDescription) !== source.hash } : null,
        } });
      }
      const onlyArchived = req.query && req.query.archived === "1";
      const all = await listJobs({ includeArchived: true });
      const jobs = all.filter(j => !!j.archived === !!onlyArchived);
      if (req.query?.q !== undefined) {
        return res.status(200).json({ matchingIds: jobs.filter(j => matchesSearch(j, String(req.query.q).slice(0, 500))).map(j => j.id) });
      }
      // Attach view/interaction counts for any job with a linked fit report.
      const ids = jobs.map((j) => j.fitReportId).filter(Boolean);
      const [stats, analysed, unlinked, activeRuns, applications, generalCv, filteredCount] = await Promise.all([
        getStats(ids), getReportSources(ids), findUnlinkedReportIds(all),
        getActiveRuns(["jev-score-all", "adopt", "link-check-all"]),
        getApplicationCvSummaries(jobs.map(job => job.id)),
        generalCvFields(),
        countFilteredJobs().catch(() => null),
      ]);
      // Whether the row's description has moved on since it was analysed.
      // Read from the report rather than stamped on the row when the analysis
      // runs: the report holds the exact text it was built from, so the answer
      // cannot drift out of step with reality however the row was edited.
      res.status(200).json({
        jobs: jobs.map((j) => ({
          ...jobSummary(j),
          ...applicationCvFields(j, applications[j.id]),
          generalCv,
          stats: j.fitReportId ? stats[j.fitReportId] || null : null,
          jd: j.fitReportId && analysed[j.fitReportId] !== undefined
            ? { was: analysed[j.fitReportId].length, now: j.jobDescription.length, stale: hashJD(j.jobDescription) !== analysed[j.fitReportId].hash }
            : null,
        })),
        stages: JOB_STAGES,
        unlinked: unlinked.length,
        archivedCount: all.filter(j => j.archived).length,
        activeCount: all.filter(j => !j.archived).length,
        filteredCount,
        models: MODELS.map(({ id, label }) => ({ id, label })),
        modelLabels: MODEL_LABELS,
        archiveOnStage: ARCHIVE_ON_STAGE,
        features: { coverDispatchEnabled: coverDispatchEnabled(), screenDispatchEnabled: screenDispatchEnabled(), jevEnabled: jevEnabled() },
        viewingArchived: onlyArchived,
        activeRuns,
        sample: sampleMode,
        linkCheckIds: all.filter(linkCheckEligible).map(j => j.id),
      });
      return;
    }

    if (req.method === "POST") {
      const body = req.body || {};

      if (body.action === "activity") {
        const labels = { listing_opened: "Original job listing opened", fit_link_copied: "Fit link copied by admin", answer_copied: "Application answer copied" };
        const job = body.id ? await getJob(body.id) : null;
        if (!job || !Object.hasOwn(labels, body.event)) return res.status(400).json({ error: "Invalid job activity" });
        await appendAudit("job", job.id, auditEvent("admin." + body.event, labels[body.event], "", { actor: "admin" }));
        return res.status(200).json({ ok: true });
      }

      if (body.action === "reset-sample" && sampleMode) {
        await ensureSampleData({ reset: true });
        return res.status(200).json({ ok: true });
      }

      // Moves a screened-out job into the pipeline at New. No AI work runs.
      if (body.action === "move-filtered") {
        if (typeof body.id !== "string" || !body.id) return res.status(400).json({ error: "Missing filtered job id" });
        const job = await moveFilteredJob(body.id);
        try { await appendAudit("job", job.id, auditEvent("admin.filtered_moved", "Moved from Filtered to the pipeline", "", { actor: "admin" })); }
        catch { console.warn("Moved a filtered job; its audit entry could not be written."); }
        // The move itself has succeeded; fetching details and assessing fit
        // follow in the background and can be retried with Assess fit.
        let completed = job, completionError = "";
        try { completed = await startMovedJobCompletion(job) || job; }
        catch (error) { completionError = error.message || "Could not start the fit assessment."; }
        return res.status(200).json({ job: jobSummary(completed), ...(completionError ? { completionError } : {}) });
      }

      if (body.action === "add-linkedin") {
        if (typeof body.url !== "string" || !body.url.trim() || body.url.length > 2000) return res.status(400).json({ error: "Paste a LinkedIn job link." });
        const added = await addLinkedInJob(body.url);
        if (added.existing) return res.status(200).json({ existing: jobSummary(added.existing) });
        try { await appendAudit("job", added.job.id, auditEvent("admin.linkedin_link_added", "Added from a LinkedIn link", "", { actor: "admin" })); }
        catch { console.warn("Added a role from a LinkedIn link; its audit entry could not be written."); }
        return res.status(200).json({ job: jobSummary(added.job), ...(added.completionError ? { completionError: added.completionError } : {}) });
      }

      // Empties Filtered up to when the list was loaded. Records stay hidden so
      // reposts of cleared jobs are still recognised.
      if (body.action === "clear-filtered") {
        if (typeof body.before !== "string" || !body.before) return res.status(400).json({ error: "Reload Filtered and try again." });
        return res.status(200).json(await clearFilteredJobs({ before: body.before }));
      }

      if (body.action === "letter-token") {
        const job = body.id ? await getJob(body.id) : null;
        if (!job || !(await getActiveCoverArtifact(job))) return res.status(404).json({ error: "No cover letter for this role yet." });
        return res.status(200).json({ token: makeViewToken(job.id) });
      }

      if (body.action === "artifact-token") {
        const job = body.id ? await getJob(body.id) : null;
        const artifact = body.kind === "research" ? await getActiveResearch(job) : await getActiveBrief(job);
        if (!job || !artifact) return res.status(404).json({ error: `No ${body.kind === "research" ? "research" : "screen brief"} for this role yet.` });
        return res.status(200).json({ token: makeViewToken(job.id) });
      }

      const proposalResult = await proposalAction(body, { changeJob: updateJobFromBody });
      if (proposalResult) return res.status(proposalResult.status).json(proposalResult.json);

      if (!body.company && !body.role) {
        res.status(400).json({ error: "Need at least a company or a role." });
        return;
      }
      const saved = await saveJob(body);
      const generationErrors = [];
      res.status(200).json({ job: { ...jobDetail(saved), ...await cvWriteFields(saved, generationErrors) }, generationErrors });
      return;
    }

    if (req.method === "PATCH") {
      const { id } = req.query || {};
      if (!id) {
        res.status(400).json({ error: "Missing id" });
        return;
      }
      const { status, json } = await updateJobFromBody(id, req.body || {});
      return res.status(status).json(json);
    }

    // Delete is only allowed once a row is archived, so removal is always a
    // second, deliberate step rather than one misplaced click. The fit report
    // itself is left alone: any link already shared keeps resolving.
    if (req.method === "DELETE") {
      const { id } = req.query || {};
      if (!id) {
        res.status(400).json({ error: "Missing id" });
        return;
      }
      const job = await getJob(id);
      if (!job) {
        res.status(404).json({ error: "Job not found" });
        return;
      }
      if (!job.archived) {
        res.status(409).json({ error: "Archive this row before deleting it." });
        return;
      }
      await deleteCoverArtifacts(id);
      await deleteScreenArtifacts(id);
      await deleteTaskResults(id);
      await deleteJob(id, { requireArchived: true });
      res.status(200).json({ ok: true });
      return;
    }

    res.status(405).json({ error: "Method not allowed" });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.status ? err.message : "Unexpected error", detail: String(err).slice(0, 300) });
  }
}

const jobsHandler = withSettingsHandler(handler);
// Share the existing function to stay within the current hosting plan. CV
// previews have their own scoped read token and must bypass the jobs auth wrapper.
// The email routine has its own secret, so it bypasses the admin wrapper too.
export default async function route(req, res) {
  if (req.query?.document === 'cv') {
    const { default: cvHandler } = await import('../../lib/handlers/admin-cv.js');
    return cvHandler(req, res);
  }
  if (req.query?.routine) return routineHandler(req, res);
  return jobsHandler(req, res);
}
