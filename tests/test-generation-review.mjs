process.env.ADMIN_SECRET = "review-secret";
process.env.ANTHROPIC_API_KEY = "sk-fake";

import assert from "node:assert/strict";
import { tasks, idempotencyKeys } from "@trigger.dev/sdk";
import handler from "../api/admin/cover.js";
import { resolveGenerationReview } from "../lib/generation-review.js";
import { researchFingerprint } from "../lib/generation-fingerprint.js";
import { saveScreenArtifact } from "../lib/screen-artifacts.js";
import { JEV_MODEL } from "../lib/jev.js";
import * as store from "../lib/store.js";

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log("  ok   " + name); }
  catch (error) { failed++; console.log("  FAIL " + name + "\n" + error.stack); }
}
function response() {
  return { code: 0, body: null, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; }, setHeader() {} };
}
async function call(body) {
  const res = response();
  await handler({ method: "POST", headers: { "x-admin-secret": "review-secret" }, body }, res);
  return res;
}

const originalTrigger = tasks.trigger;
const originalKey = idempotencyKeys.create;
let triggers = [];
tasks.trigger = async (taskId, payload) => { triggers.push({ taskId, payload }); return { id: "run-" + triggers.length }; };
idempotencyKeys.create = async (key) => key;

try {
  await test("review is read-only and resolves an allowed model", async () => {
    const job = await store.saveJob({ company: "Review", role: "EM", jobDescription: "A complete engineering leadership role description." });
    const res = await call({ action: "review", kind: "analyse", id: job.id, model: "not-a-model" });
    assert.equal(res.code, 200);
    assert.equal(res.body.review.model, "gpt-6.1-sol");
    assert.equal(triggers.length, 0);
    assert.equal((await store.getJob(job.id)).analysisRun == null, true);
  });

  await test("generation without a reviewed fingerprint is rejected", async () => {
    const job = await store.saveJob({ company: "No review", role: "EM", jobDescription: "A complete engineering leadership role description." });
    const res = await call({ kind: "analyse", id: job.id, model: "gpt-6.1-sol", requestId: "missingreview01" });
    assert.equal(res.code, 409);
    assert.equal(res.body.code, "REVIEW_STALE");
    assert.equal(triggers.length, 0);
  });

  await test("reviewed submit dispatches exactly once", async () => {
    const job = await store.saveJob({ company: "Submit", role: "EM", jobDescription: "A complete engineering leadership role description." });
    const review = (await call({ action: "review", kind: "analyse", id: job.id, model: "gpt-6.1-sol" })).body.review;
    const before = triggers.length;
    const res = await call({ kind: review.effectiveKind, id: job.id, model: review.model,
      reviewFingerprint: review.fingerprint, requestId: "reviewedsubmit01" });
    assert.equal(res.code, 202);
    assert.equal(triggers.length, before + 1);
    assert.equal(triggers.at(-1).taskId, "fit-analysis");
  });

  await test("changed inputs stop submission before dispatch", async () => {
    const job = await store.saveJob({ company: "Changed", role: "EM", jobDescription: "A complete engineering leadership role description." });
    const review = await resolveGenerationReview({ kind: "analyse", id: job.id, model: "gpt-6.1-sol" });
    await store.updateJob(job.id, { instructions: "Use a different angle." });
    const before = triggers.length;
    const res = await call({ kind: "analyse", id: job.id, model: "gpt-6.1-sol",
      reviewFingerprint: review.fingerprint, requestId: "changedinputs01" });
    assert.equal(res.code, 409);
    assert.equal(res.body.code, "REVIEW_STALE");
    assert.equal(triggers.length, before);
  });

  await test("bulk assessment dispatches only the listed roles without generating fit pages", async () => {
    process.env.TYPESAFE_API_KEY = "test";
    try {
      const one = await store.saveJob({ company: "Bulk one", role: "EM", jobDescription: "A complete engineering leadership role description." });
      const reportId = await store.saveReport({ company: "Existing", job_title: "Lead", job_description: "An existing complete role description.", created_at: new Date().toISOString() });
      const existing = await store.saveJob({ company: "Bulk existing", role: "Lead", jobDescription: "", fitReportId: reportId });
      const body = { kind: "jev-score-all", jobIds: [one.id, existing.id] };
      const review = (await call({ ...body, action: "review" })).body.review;
      assert.equal(review.jobs.length, 2);
      assert.equal(review.model, JEV_MODEL);
      await store.saveJob({ company: "Bulk later", role: "EM", jobDescription: "Another complete engineering leadership role description." });
      const before = triggers.length;
      const res = await call({ ...body, model: review.model, reviewFingerprint: review.fingerprint, requestId: "bulkscope001" });
      assert.equal(res.code, 202);
      assert.equal(triggers.length, before + 1);
      assert.deepEqual(new Set(triggers.at(-1).payload.jobs.map((job) => job.id)), new Set(body.jobIds));
      assert.equal(triggers.at(-1).taskId, "jev-score-all");
      assert.equal(triggers.at(-1).payload.jobs.some((job) => "mode" in job || "reportId" in job), false);
      assert.equal((await store.getJob(existing.id)).fitReportId, reportId);
      const expanded = await call({ ...body, jobIds: [...body.jobIds, "new-role"], reviewFingerprint: review.fingerprint, requestId: "bulkscope002" });
      assert.equal(expanded.code, 409);
      assert.equal(triggers.length, before + 1);
      await store.updateJob(one.id, { instructions: "Changed after the review." });
      const changed = await call({ ...body, reviewFingerprint: review.fingerprint, requestId: "bulkscope003" });
      assert.equal(changed.code, 409);
      assert.equal(triggers.length, before + 1);
      const legacy = await call({ kind: "analyse-all", jobIds: body.jobIds, requestId: "legacy-bulk01" });
      assert.equal(legacy.code, 400);
      assert.equal(triggers.length, before + 1);
    } finally {
      delete process.env.TYPESAFE_API_KEY;
    }
  });

  await test("brief review uses selected-model research reuse truth", async () => {
    const reportId = await store.saveReport({ company: "Model", job_title: "EM", job_description: "JD", pitch: "p", categories: [], differentiators: [] });
    let job = await store.saveJob({ company: "Model", role: "EM", jobDescription: "JD", fitReportId: reportId });
    await saveScreenArtifact("research", job.id, "research-model", { at: new Date().toISOString(), model: "claude-sonnet-5-5", sources: [] });
    await store.updateJob(job.id, { researchId: "research-model", researchAt: new Date().toISOString(), researchModel: "claude-sonnet-5-5",
      researchFingerprint: researchFingerprint(job) });
    const same = await resolveGenerationReview({ kind: "prepare-screen", id: job.id, model: "claude-sonnet-5-5" });
    const different = await resolveGenerationReview({ kind: "prepare-screen", id: job.id, model: "claude-opus-5-5" });
    const instructed = await resolveGenerationReview({ kind: "prepare-screen", id: job.id, model: "claude-sonnet-5-5", versionInstructions: "Emphasise leadership in the brief" });
    assert.equal(instructed.kind, "brief", "brief-specific instructions do not force another research call");
    assert.equal(instructed.payload.versionInstructions, "Emphasise leadership in the brief");
    assert.equal(same.kind, "brief");
    assert.equal(same.review.researchAction, "reuse");
    assert.equal(different.kind, "prepare-screen");
    assert.equal(different.review.researchAction, "refresh");
  });
  await test("supplemental instructions are reviewed, dispatched and never saved as generic instructions", async () => {
    const job = await store.saveJob({ company: "Instructions", role: "EM", jobDescription: "A complete engineering leadership role description.", instructions: "Generic guidance" });
    const body = { kind: "analyse", id: job.id, model: "claude-sonnet-5-5", versionInstructions: "Highlight mentoring" };
    const review = (await call({ ...body, action: "review" })).body.review;
    const before = triggers.length;
    const stale = await call({ ...body, versionInstructions: "Focus on architecture", reviewFingerprint: review.fingerprint, requestId: "instructions-changed" });
    assert.equal(stale.code, 409);
    assert.equal(triggers.length, before);
    const valid = await call({ ...body, reviewFingerprint: review.fingerprint, requestId: "instructions-reviewed" });
    assert.equal(valid.code, 202);
    assert.equal(triggers.at(-1).payload.versionInstructions, body.versionInstructions);
    assert.equal((await store.getJob(job.id)).instructions, "Generic guidance");
    const invalid = await call({ ...body, action: "review", versionInstructions: "x".repeat(4001) });
    assert.equal(invalid.code, 400);
  });

  await test("a cover letter defaults to Claude Sonnet and keeps any chosen model", async () => {
    const job = await store.saveJob({ company: "Letter", role: "EM", jobDescription: "A complete engineering leadership role description." });
    const review = async model => (await call({ action: "review", kind: "cover", id: job.id, ...(model ? { model } : {}) })).body.review;
    assert.equal((await review()).model, "claude-sonnet-5-5");
    assert.equal((await review("not-a-model")).model, "claude-sonnet-5-5");
    for (const model of ["gpt-6.1-sol", "gpt-6-astra", "claude-opus-5-5", "claude-sonnet-5-5"]) assert.equal((await review(model)).model, model);
    const unnamed = await review();
    const res = await call({ kind: "cover", id: job.id, reviewFingerprint: unnamed.fingerprint, requestId: "coverdefault01" });
    assert.equal(res.code, 202, JSON.stringify(res.body));
    assert.equal(triggers.at(-1).payload.model, "claude-sonnet-5-5");
  });

  await test("Jev routing does not choose the cover letter model", async () => {
    process.env.TYPESAFE_API_KEY = "test";
    try {
      const job = await store.saveJob({ company: "Routed", role: "EM", jobDescription: "A complete engineering leadership role description." });
      const resolved = await resolveGenerationReview({ kind: "cover", id: job.id });
      assert.equal(resolved.model, "claude-sonnet-5-5");
      assert.ok(!resolved.routing && !resolved.review.routing);
      assert.equal(resolved.payload.modelRouting, false);
    } finally {
      delete process.env.TYPESAFE_API_KEY;
    }
  });
} finally {
  tasks.trigger = originalTrigger;
  idempotencyKeys.create = originalKey;
}

console.log("\npassed " + passed + ", failed " + failed);
process.exit(failed ? 1 : 0);
