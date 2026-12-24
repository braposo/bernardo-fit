// The jobs PATCH path, shared by a manual edit in the admin and applying an email
// status proposal, so every stage change has the same audit, archiving, review
// decision and CV submission. Moving a role never starts document generation.
import { mutateJob, editQuestion, JOB_STAGES, normaliseJobStage } from "./store.js";
import { jobSummary } from "./job-view.js";
import { getApplicationCv, markApplicationCvSubmitted } from "./application-cv-store.js";
import { withApplicationCvFields } from "./application-cv-view.js";
import { supersedeOpenProposals } from "./status-proposals.js";
import { recordReviewDecision, validateDecisionInput } from "./review-decisions.js";

export async function cvFields(job) {
  const { hasCv, cvRun, applicationFitUrl, applicationCv, generalCv } = await withApplicationCvFields(job);
  return { hasCv, cvRun, applicationFitUrl, applicationCv, generalCv };
}
export async function cvWriteFields(job, errors) {
  try { return await cvFields(job); }
  catch { errors.push('The role was saved, but its CV status could not be refreshed. Reload to check it.'); return {}; }
}

// extraPatch(current) adds fields to the same guarded write (a proposal's
// timeline entry and learned email ids). guard(current) returning false leaves
// the job untouched and returns 409.
// keepProposalId is the proposal being applied; a real stage change dismisses
// the job's other open proposals as superseded.
// Returns { status, json }.
export async function updateJobFromBody(id, body, { extraPatch, guard, keepProposalId = "", now = new Date() } = {}) {
  const EDITABLE = ["company", "role", "notes", "instructions", "jobDescription", "stage", "archived",
    "fitReportId", "location", "locationMode", "salary", "replyOwed", "userViewed", "closed", "sourceUrl", "applicationUrl"];
  const patch = Object.fromEntries(EDITABLE.filter(k => body[k] !== undefined).map(k => [k, body[k]]));
  if (body.questions !== undefined) {
    if (!Number.isInteger(body.revision)) return { status: 409, json: { error: "Edit one question at a time, or reload before replacing the question list." } };
    patch.questions = body.questions;
  }
  if (patch.stage !== undefined) patch.stage = normaliseJobStage(patch.stage);
  if (patch.stage && !JOB_STAGES.includes(patch.stage)) return { status: 400, json: { error: "Unknown stage" } };
  if (patch.applicationUrl !== undefined) {
    const value = String(patch.applicationUrl || "").trim();
    if (value && !/^https?:\/\/[^\s]+$/i.test(value)) return { status: 400, json: { error: "The application link must start with http:// or https://" } };
    patch.applicationUrl = value;
  }
  let decision;
  try { decision = validateDecisionInput(body.decision); }
  catch (error) { return { status: 400, json: { error: error.message } }; }
  // Read inside the guarded write so a concurrent move cannot record twice.
  let previousStage, blocked = false;
  // Shared storage applies terminal-stage archiving and explicit restores.
  let job = body.question ? await editQuestion(id, body.question)
    : await mutateJob(id, current => {
      blocked = !!guard && !guard(current);
      if (blocked) return undefined;
      previousStage = normaliseJobStage(current.stage) || "new";
      const changed = key => body[key] !== undefined && JSON.stringify(body[key]) !== JSON.stringify(current[key] ?? "");
      const invalidation = {};
      if (["company", "role", "sourceUrl"].some(changed)) invalidation.researchFingerprint = "";
      if (["company", "role", "sourceUrl", "notes", "instructions", "jobDescription", "fitReportId", "location", "locationMode", "salary", "questions"].some(changed)) invalidation.briefFingerprint = "";
      // A link typed by hand is kept until it is cleared; a changed listing
      // link discards what was found on the old one.
      const links = {};
      if (changed("sourceUrl")) Object.assign(links, { linkCheck: null, sourceUrlSource: patch.sourceUrl ? "manual" : "" },
        current.applicationUrlSource === "manual" ? {} : { applicationUrl: "", applicationUrlSource: "" });
      if (changed("applicationUrl")) Object.assign(links, { linkCheck: null, applicationUrlSource: patch.applicationUrl ? "manual" : "" });
      return { ...patch, ...links, ...invalidation, ...(extraPatch ? extraPatch(current) : {}) };
    }, { expectedRevision: body.questions !== undefined ? body.revision : undefined });
  if (!job) return { status: 404, json: { error: "Job not found" } };
  if (blocked) return { status: 409, json: { error: "The job changed before this could be saved." } };
  if (!body.question && patch.stage !== undefined && previousStage !== (normaliseJobStage(job.stage) || "new")) {
    await supersedeOpenProposals(id, { exceptId: keepProposalId, now });
  }
  const generationErrors = [];
  if (!body.question && patch.stage !== undefined && previousStage === "new" && job.stage && job.stage !== "new") {
    try {
      await recordReviewDecision({ job, fromStage: "new", toStage: job.stage, decision, score: jobSummary(job).score, now });
    } catch (error) {
      console.warn("Saved a stage change; its review decision could not be recorded.", error?.message || "");
      generationErrors.push("The stage was saved, but the reason could not be recorded.");
    }
  }
  if (patch.stage === "applied" && !body.question) {
    try {
      const application = await getApplicationCv(job.id);
      if (application?.currentVersionId) await markApplicationCvSubmitted(job.id, body.cvVersionId || application.currentVersionId);
    } catch (error) { generationErrors.push(error.message || 'The stage was saved, but the CV version could not be recorded.'); }
  }
  return { status: 200, json: { generationErrors, job: { ...jobSummary(job),
    ...await cvWriteFields(job, generationErrors),
    ...Object.fromEntries(Object.keys(patch).map(k => [k, job[k]])),
    ...(body.question ? { questions: job.questions } : {}),
  } } };
}
