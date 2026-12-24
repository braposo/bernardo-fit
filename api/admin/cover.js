import { sampleMode } from "../../lib/sample-mode.js";
import { ensureSampleData, sampleFetch } from "../../lib/sample-data.js";
import { eligibleLinkCheckIds, executeLinkCheck, linkCheckEligible, summariseLinkChecks } from "../../lib/link-check-work.js";
import { executeCoverWork } from "../../lib/cover-work.js";
import { checkAndCountRate } from "../../lib/store.js";
import { realtimeCredentials } from "../../lib/realtime-token.js";
import { withSettingsHandler } from "../../lib/sanity/settings-handler.js";
import { assertStorageDispatch } from "../../lib/task-policy.js";
import { idempotencyKeys, runs, tasks } from "@trigger.dev/sdk";
import { requireAdmin } from "../../lib/admin.js";
import { digest } from "../../lib/generation-fingerprint.js";
import { assertReviewedScope, resolveGenerationReview, REVIEWED_GENERATION_KINDS } from "../../lib/generation-review.js";
import { getJob, mutateJob } from "../../lib/store.js";
import { getApplicationCv, claimApplicationCvRun, updateApplicationCvRun } from "../../lib/application-cv-store.js";
import { resolveModel } from "../../lib/models.js";
import { clearActiveRun, getReceiptForRequest, getRunReceipt, saveActiveRun, saveRunReceipt } from "../../lib/run-receipts.js";
import { ADOPT_TASK_ID, ANALYSIS_TASK_ID, APPLICATION_TASK_ID, ANALYSE_ALL_TASK_ID, SCORE_LISTED_TASK_ID, ANSWER_TASK_ID, BRIEF_TASK_ID,
  COVER_TASK_ID, CV_TASK_ID, FILTERED_ENRICH_TASK_ID, PREPARE_SCREEN_TASK_ID, RESEARCH_TASK_ID, TERMINAL_RUN_STATUSES,
  coverDispatchEnabled, screenDispatchEnabled } from "../../lib/task-policy.js";

const SPECS = {
  "jev-score": { taskId: "jev-score", field: "jevRun" },
  // Started by moving a role out of Filtered; reported like a fit assessment.
  "filtered-enrich": { taskId: FILTERED_ENRICH_TASK_ID, field: "jevRun", statusOnly: true },
  cover: { taskId: COVER_TASK_ID, field: "coverRun" },
  application: { taskId: APPLICATION_TASK_ID, field: "applicationRun" },
  cv: { taskId: CV_TASK_ID, field: "cvRun", applicationCv: true },
  research: { taskId: RESEARCH_TASK_ID, field: "researchRun" },
  brief: { taskId: BRIEF_TASK_ID, field: "briefRun" },
  "prepare-screen": { taskId: PREPARE_SCREEN_TASK_ID, field: "prepareRun" },
  analyse: { taskId: ANALYSIS_TASK_ID, field: "analysisRun" },
  regenerate: { taskId: ANALYSIS_TASK_ID, field: "analysisRun" },
  answer: { taskId: ANSWER_TASK_ID, field: "questionRun" },
  "analyse-all": { taskId: ANALYSE_ALL_TASK_ID, global: true, statusOnly: true },
  "jev-score-all": { taskId: SCORE_LISTED_TASK_ID, global: true },
  adopt: { taskId: ADOPT_TASK_ID, global: true },
  "link-check": { taskId: "job-link-check", field: "linkRun" },
  "link-check-all": { taskId: "job-link-sweep", global: true },
  ingest: { taskId: null, global: true, statusOnly: true },
};
const validRequestId = (value) => /^[a-zA-Z0-9_-]{8,100}$/.test(String(value || "")) ? String(value) : "";
const origin = () => (process.env.PUBLIC_BASE_URL || "https://fit.bernardoraposo.com").replace(/\/$/, "");
const finished = () => new Date().toISOString();

async function writeRun(jobId, spec, body, run) {
  if (spec.global) return;
  if (spec.applicationCv) return updateApplicationCvRun(jobId, run.requestId, run);
  await mutateJob(jobId, (current) => {
    if (spec.field === "questionRun") {
      return { questions: (current.questions || []).map((q) => q.id === body.questionId && q.run?.requestId === run.requestId &&
        !(run.status === "queued" && ["completed", "superseded", "failed"].includes(q.run?.status)) ? { ...q, run } : q) };
    }
    return current[spec.field]?.requestId === run.requestId &&
      !(run.status === "queued" && ["completed", "superseded", "failed"].includes(current[spec.field]?.status)) ? { [spec.field]: run } : undefined;
  });
}

// The winning request ID is the provider idempotency key. Two browser requests
// for identical in-flight work therefore dispatch/recover the same child task.
// Completed runs remain eligible for a deliberate rewrite with a new request ID.
export async function claimRun(jobId, spec, body, pending) {
  if (spec.global) return pending;
  if (spec.applicationCv) {
    const job = await getJob(jobId);
    if (!job || job.archived) throw Object.assign(new Error("Restore this role before generating its CV."), { status: 409 });
    return (await claimApplicationCvRun(job, pending)).run;
  }
  let selected = pending;
  await mutateJob(jobId, current => {
    const previous = spec.field === "questionRun"
      ? current.questions?.find(q => q.id === body.questionId)?.run : current[spec.field];
    if (previous?.model === pending.model && previous?.fingerprint === pending.fingerprint && ["dispatching", "queued"].includes(previous.status)) {
      selected = previous;
      return undefined;
    }
    selected = pending;
    return spec.field === "questionRun"
      ? { questions: (current.questions || []).map(q => q.id === body.questionId ? { ...q, run: pending } : q) }
      : { [spec.field]: pending };
  });
  return selected;
}

export async function settleRun(receipt, spec, run) {
  if (spec.global) return;
  const status = run.status === "COMPLETED"
    ? ["completed", "superseded", "needs_review"].includes(run.output?.outcome) ? run.output.outcome : "completed"
    : "failed";
  if (spec.applicationCv) {
    const application = await getApplicationCv(receipt.jobId);
    if (application?.run?.runId === receipt.runId && ["dispatching", "queued", "running"].includes(application.run.status)) {
      await updateApplicationCvRun(receipt.jobId, receipt.requestId, { status, finishedAt: finished(),
        ...(run.error?.message ? { error: run.error.message } : {}) });
    }
    return;
  }
  await mutateJob(receipt.jobId, (current) => {
    if (spec.field === "questionRun") return { questions: (current.questions || []).map((q) =>
      q.id === receipt.questionId && q.run?.runId === receipt.runId && ["dispatching", "queued"].includes(q.run.status)
        ? { ...q, run: { ...q.run, status, finishedAt: finished() } } : q) };
    return current[spec.field]?.runId === receipt.runId && ["dispatching", "queued"].includes(current[spec.field].status)
      ? { [spec.field]: { ...current[spec.field], status, finishedAt: finished() } } : undefined;
  });
}

async function restoreRunPointer(receipt, spec) {
  if (spec.global) return;
  if (spec.applicationCv) {
    const application = await getApplicationCv(receipt.jobId);
    if (application?.run?.requestId === receipt.requestId && ["dispatching", "queued"].includes(application.run.status))
      await updateApplicationCvRun(receipt.jobId, receipt.requestId, { runId: receipt.runId, status: "queued" });
    return;
  }
  await mutateJob(receipt.jobId, (current) => {
    if (spec.field === "questionRun") return { questions: (current.questions || []).map((q) =>
      q.id === receipt.questionId && q.run?.requestId === receipt.requestId && !["completed", "superseded", "failed"].includes(q.run?.status)
        ? { ...q, run: { ...q.run, runId: receipt.runId, status: "queued" } } : q) };
    return current[spec.field]?.requestId === receipt.requestId && !["completed", "superseded", "failed"].includes(current[spec.field]?.status)
      ? { [spec.field]: { ...current[spec.field], runId: receipt.runId, status: "queued" } } : undefined;
  });
}

async function handler(req, res) {
  if (!requireAdmin(req, res)) return;
  res.setHeader("Cache-Control", "private, no-store");
  try {
    if (req.method === "GET") {
      const receipt = await getRunReceipt(String(req.query?.run || ""));
      const spec = receipt && SPECS[receipt.kind];
      if (!receipt || !spec) return res.status(404).json({ error: "Run not found" });
      if (req.query?.realtime === "1") return res.status(200).json({ kind: receipt.kind, jobId: receipt.jobId, questionId: receipt.questionId, ...await realtimeCredentials(receipt.runId) });
      const run = await runs.retrieve(receipt.runId);
      const terminal = TERMINAL_RUN_STATUSES.has(run.status);
      if (terminal) await settleRun(receipt, spec, run);
      if (terminal && spec.global) await clearActiveRun(receipt.kind, receipt.runId);
      return res.status(200).json({ kind: receipt.kind, runId: run.id, jobId: receipt.jobId,
        requestId: receipt.requestId, status: run.status, terminal,
        phase: run.metadata?.phase || (run.status === "COMPLETED" ? "completed" : "queued"),
        ...(run.status === "COMPLETED" && run.output ? { result: run.output } : {}),
        ...(terminal && run.status !== "COMPLETED" ? { error: run.error?.message || ({ CANCELED: "Task canceled.", EXPIRED: "Task expired before it could finish.", TIMED_OUT: "Task timed out." }[run.status] || "Background work failed.") } : {}),
      });
    }
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
    const body = req.body || {};
    if (sampleMode && body.action !== "review") return await runSample(req, res, body);
    if (!sampleMode) assertStorageDispatch();
    if (body.action === "review") {
      const resolved = await resolveGenerationReview(body);
      return res.status(200).json({ review: resolved.review });
    }
    const kind = String(body.kind || "cover");
    const spec = SPECS[kind];
    let requestId = validRequestId(body.requestId);
    const ownerId = spec?.global ? "batch" : String(body.id || "");
    if (!requestId || !spec || !ownerId) return res.status(400).json({ error: "Missing id, valid kind, or valid requestId" });
    if (spec.statusOnly) return res.status(400).json({ error: "This work starts from its dedicated input endpoint." });
    if (kind === "link-check" && !linkCheckEligible(await getJob(ownerId))) return res.status(409).json({ error: "Only New and Reviewing roles are checked." });
    const recovered = await getReceiptForRequest(kind, ownerId, requestId);
    if (recovered) {
      await restoreRunPointer(recovered, spec);
      return res.status(202).json({ runId: recovered.runId, requestId, kind, recovered: true });
    }
    if (kind === "cover" && !coverDispatchEnabled()) return res.status(503).json({ error: "This generation is temporarily paused." });
    if (["research", "brief", "prepare-screen"].includes(kind) && !screenDispatchEnabled()) {
      return res.status(503).json({ error: "This generation is temporarily paused." });
    }
    let resolved = null;
    if (REVIEWED_GENERATION_KINDS.has(kind)) {
      resolved = await resolveGenerationReview(body);
      assertReviewedScope(body, resolved);
    }
    const job = spec.global ? null : (resolved?.job || await getJob(ownerId));
    if (!spec.global && !job) return res.status(404).json({ error: "Job not found" });
    const model = resolved?.model || resolveModel(body.model);
    const built = resolved
      ? { fingerprint: resolved.workFingerprint, payload: { ...resolved.payload, ...(["cover", "cv", "application"].includes(kind) ? { origin: origin() } : {}) } }
      : { fingerprint: digest({ kind, requestId, model }), payload: { model } };
    const prior = spec.applicationCv ? (await getApplicationCv(ownerId))?.run
      : spec.field === "questionRun" ? job?.questions?.find(q => q.id === body.questionId)?.run : job?.[spec.field];
    if (prior?.runId && (spec.applicationCv || prior.fingerprint === built.fingerprint) && ["dispatching", "queued", "running"].includes(prior.status)) {
      const currentRun = await runs.retrieve(prior.runId);
      if (TERMINAL_RUN_STATUSES.has(currentRun.status)) {
        await settleRun({ jobId: ownerId, questionId: body.questionId, requestId: prior.requestId, runId: prior.runId }, spec, currentRun);
      }
    }
    const startedAt = new Date().toISOString();
    let pendingRun = { requestId, runId: "", model, fingerprint: built.fingerprint,
      status: "dispatching", startedAt, finishedAt: "" };
    pendingRun = await claimRun(ownerId, spec, body, pendingRun);
    if (spec.applicationCv && pendingRun?.fingerprint !== built.fingerprint) {
      throw Object.assign(new Error("A CV is already being prepared from different inputs. Wait for it to finish before generating another version."), { status: 409 });
    }
    requestId = pendingRun.requestId;
    try {
      const key = await idempotencyKeys.create(`${kind}:${ownerId}:${requestId}`, { scope: "global" });
      const handle = await tasks.trigger(spec.taskId, { jobId: ownerId, requestId, fingerprint: built.fingerprint,
        ...built.payload }, { idempotencyKey: key, idempotencyKeyTTL: "30d",
        tags: [`${spec.global ? "batch" : "job"}:${ownerId}`, `request:${requestId}`] });
      const receipt = await saveRunReceipt({ kind, requestId, runId: handle.id, jobId: ownerId,
        fingerprint: built.fingerprint, ...(kind === "answer" ? { questionId: body.questionId } : {}) });
      if (spec.global) await saveActiveRun(kind, receipt);
      await writeRun(ownerId, spec, body, { ...pendingRun, runId: handle.id, status: "queued" });
      return res.status(202).json({ runId: handle.id, requestId, kind, recovered: false });
    } catch (error) {
      // The service may have accepted the task before the connection failed.
      // Keep the claimed ID so a retry recovers through the same idempotency key.
      throw error;
    }
  } catch (error) {
    res.status(error.status || 500).json({ error: error.message || "Unexpected error", ...(error.code ? { code: error.code } : {}), detail: error.detail });
  }
}

// A preview on sample data has no workers, so the work runs in this request.
async function runSample(req, res, body) {
  await ensureSampleData();
  const kind = String(body.kind || "cover");
  if (kind === "link-check" || kind === "link-check-all") {
    const ids = kind === "link-check" ? [String(body.id || "")] : await eligibleLinkCheckIds();
    const results = [];
    for (const id of ids) results.push(await executeLinkCheck(id, { fetchPage: sampleFetch }));
    return res.status(200).json({ sample: true, kind, result: kind === "link-check" ? results[0] : summariseLinkChecks(results) });
  }
  if (kind !== "cover") return res.status(503).json({ error: "This preview runs on sample data. Only link checks and cover letters work here." });
  const resolved = await resolveGenerationReview(body);
  assertReviewedScope(body, resolved);
  if (!(await checkAndCountRate("sample-cover", 30, 86400)).allowed) return res.status(429).json({ error: "This preview has written its letters for today." });
  const jobId = String(body.id), requestId = validRequestId(body.requestId);
  if (!requestId) return res.status(400).json({ error: "Missing requestId" });
  await mutateJob(jobId, () => ({ coverRun: { requestId, runId: "", model: resolved.model, fingerprint: resolved.workFingerprint,
    status: "dispatching", startedAt: new Date().toISOString(), finishedAt: "" } }));
  try {
    const result = await executeCoverWork({ jobId, requestId, fingerprint: resolved.workFingerprint, ...resolved.payload });
    return res.status(200).json({ sample: true, kind, result });
  } catch (error) {
    await mutateJob(jobId, current => ({ coverRun: { ...current.coverRun, status: "failed", finishedAt: finished() } }));
    throw error;
  }
}

export default withSettingsHandler(handler);
