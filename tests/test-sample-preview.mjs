// A sample preview has no content store. The cover letter must still open,
// without reaching for one. No network.
process.env.VERCEL_ENV = "preview";
process.env.ANTHROPIC_API_KEY = "sk-fake";
delete process.env.SANITY_CONTENT_ENABLED;

const { createSiteHandler } = await import("../api/site.js");
const letterApi = (await import("../api/letter.js")).default;
const { makeViewToken } = await import("../lib/admin.js");
const { saveCoverArtifact } = await import("../lib/cover-artifacts.js");
const { getJob, updateJob } = await import("../lib/store.js");
const { ensureSampleData } = await import("../lib/sample-data.js");

let pass = 0, fail = 0;
const check = (n, c, e) => { if (c) { pass++; console.log("  ok   " + n); } else { fail++; console.log("  FAIL " + n + (e !== undefined ? " -> " + JSON.stringify(e) : "")); } };
const response = () => ({ headers: {}, statusCode: 200, body: "",
  setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, status(c) { this.statusCode = c; return this; },
  send(b) { this.body = b; return this; }, json(b) { this.body = b; return this; }, end() { return this; } });

let contentReads = 0;
const site = createSiteHandler(() => { contentReads++; throw new Error("no content token"); });
let res = response();
await site({ method: "GET", query: { page: "letter" } }, res);
check("the letter page opens", res.statusCode === 200 && res.body.includes('id="letter"'), res.statusCode);
check("it has a header and no unfilled placeholders", res.body.includes("Bernardo Raposo") && res.body.includes("window.PUBLIC_CV=") && !res.body.includes("SANITY_"));
check("no content store is read", contentReads === 0);
check("it says whether a Claude key is set, without showing it", res.headers["x-sample-claude-key"] === "set" && !JSON.stringify(res).includes("sk-fake"));
res = response();
await site({ method: "GET", query: { page: "cv" } }, res);
check("other content pages are unchanged", res.statusCode === 503, res.statusCode);

await ensureSampleData();
const saved = await saveCoverArtifact("sample-open", { vid: "sample-letter", salutation: "Dear team,", paragraphs: [{ html: "A sample letter." }], at: new Date().toISOString(), words: 3 });
await updateJob("sample-open", { coverLetterId: saved.artifact.vid });
res = response();
await letterApi({ method: "GET", query: { j: "sample-open", t: makeViewToken("sample-open") } }, res);
check("the letter itself loads for the page", res.statusCode === 200 && res.body.paragraphs?.[0].html === "A sample letter.", res.body);

console.log("\npassed " + pass + ", failed " + fail);
process.exit(fail ? 1 : 0);
