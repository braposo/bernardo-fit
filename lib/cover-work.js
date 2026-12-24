import { withVersionInstructions } from "./version-instructions.js";
import { runCoverLetter } from "./cover.js";
import { getCoverArtifact, migrateLegacyCoverArtifacts, saveCoverArtifact } from "./cover-artifacts.js";
import { coverFingerprint } from "./generation-fingerprint.js";
import { getJob, getReport, getReportRevision, mutateJob } from "./store.js";
import { resolveCoverModel } from "./models.js";

const finishedAt = () => new Date().toISOString();

async function attachArtifact({ jobId, requestId, fingerprint, model, artifact, versionCount, versionInstructions = "" }) {
  const latest = withVersionInstructions(await getJob(jobId), versionInstructions);
  if (!latest) return false;
  const report = latest.fitReportId ? await getReport(latest.fitReportId) : null;
  const reportRevision = latest.fitReportId ? await getReportRevision(latest.fitReportId) : 0;
  const selected = (!latest.fitReportId || !!report) && latest.coverRun?.requestId === requestId &&
    coverFingerprint(latest, report, model) === fingerprint;
  let attached = false;
  const patch = (current, canAttach) => {
    attached = canAttach && selected && current.coverRun?.requestId === requestId &&
      current.coverRun?.fingerprint === fingerprint && coverFingerprint(withVersionInstructions(current, versionInstructions), report, model) === fingerprint;
    if (!attached) {
      return current.coverRun?.requestId === requestId
        ? { coverRun: { ...current.coverRun, status: "superseded", finishedAt: finishedAt() } }
        : undefined;
    }
    return {
      coverLetterId: artifact.vid,
      coverLetterAt: artifact.at,
      coverLetterModel: artifact.model,
      coverLetterSalutation: artifact.salutation,
      coverLetterWords: artifact.words,
      coverLetterVersionCount: versionCount,
      coverLetter: null,
      coverLetterVersions: [],
      coverRun: { ...current.coverRun, status: "completed", finishedAt: finishedAt() },
    };
  };
  try {
    await mutateJob(jobId, (current) => patch(current, true), {
      ...(latest.fitReportId ? { expectedReportRevision: { id: latest.fitReportId, revision: reportRevision } } : {}),
    });
  } catch (error) {
    if (!error || error.code !== "REPORT_CHANGED") throw error;
    attached = false;
    await mutateJob(jobId, (current) => patch(current, false));
  }
  return attached;
}

export async function executeCoverWork({ jobId, requestId, fingerprint, model, versionInstructions = "" }) {
  const job = withVersionInstructions(await getJob(jobId), versionInstructions);
  if (!job) throw Object.assign(new Error("Job not found"), { status: 404, abort: true });
  const wantedModel = resolveCoverModel(model);
  const report = job.fitReportId ? await getReport(job.fitReportId) : null;
  if (job.fitReportId && !report) throw Object.assign(new Error("The linked fit analysis is missing."), { status: 409, abort: true });
  if (!String(job.jobDescription || "").trim()) throw Object.assign(new Error("Add the job description before writing a cover letter."), { status: 409, abort: true });

  if (job.coverRun?.requestId !== requestId || coverFingerprint(job, report, wantedModel) !== fingerprint) {
    if (job.coverRun?.requestId === requestId) {
      await mutateJob(jobId, (current) => current.coverRun?.requestId === requestId
        ? { coverRun: { ...current.coverRun, status: "superseded", finishedAt: finishedAt() } }
        : undefined);
    }
    return { outcome: "superseded", jobId, requestId };
  }

  const migration = await migrateLegacyCoverArtifacts(job);
  let persisted = await getCoverArtifact(jobId, requestId);
  let versionCount = Number(job.coverLetterVersionCount) || 0;

  if (!persisted) {
    // The letter is written from the current posting. A saved analysis only
    // suggests connections, and no fit page link goes in the letter.
    const letter = await runCoverLetter({
      report: { ...report, job_title: job.role, company: job.company, job_description: job.jobDescription },
      fitUrl: "",
      instructions: String(job.instructions || "").trim(),
      model: wantedModel,
      ref: requestId,
    });
    const saved = await saveCoverArtifact(jobId, {
      vid: requestId,
      versionInstructions: job._versionInstructions || "",
      at: letter.generatedAt,
      model: wantedModel,
      words: letter.words,
      salutation: letter.salutation,
      paragraphs: letter.paragraphs,
    }, { preserveId: job.coverLetterId || migration.activeId });
    persisted = saved.artifact;
    versionCount = saved.versionCount;
  } else {
    const saved = await saveCoverArtifact(jobId, persisted, { preserveId: job.coverLetterId || migration.activeId });
    versionCount = saved.versionCount;
  }

  const attached = await attachArtifact({
    jobId, requestId, fingerprint, model: wantedModel, artifact: persisted, versionCount, versionInstructions,
  });
  return {
    outcome: attached ? "completed" : "superseded",
    jobId,
    requestId,
    words: persisted.words,
    salutation: persisted.salutation,
  };
}
