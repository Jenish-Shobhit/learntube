#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { addSummary, need, runCommand, setOutput, sha256, sleep } from "./lib/actions.mjs";
import { isNewer, parseVersion } from "./lib/version.mjs";

const API = process.env.WEB_STORE_API || "https://chromewebstore.googleapis.com";
const DASHBOARD = "https://chrome.google.com/webstore/devconsole";
const POLLS = 120;
const every = Number(process.env.POLL_SECONDS || 5);
const item = () => `v2/publishers/${need("CHROME_PUBLISHER_ID")}/items/${need("CHROME_EXTENSION_ID")}`;

async function store(method, target, body) {
  const response = await fetch(`${API}/${target}`, {
    method,
    headers: { authorization: `Bearer ${need("WEB_STORE_TOKEN")}` },
    body,
  });
  const text = await response.text();
  let answer;
  try {
    answer = text ? JSON.parse(text) : {};
  } catch {
    answer = { error: { message: text.slice(0, 600) } };
  }
  if (response.ok && !answer.error) return answer;
  const { status = "", message = "no reason given", details } = answer.error || {};
  throw new Error(
    `The Chrome Web Store refused ${target.split(":").pop()}: ${response.status} ${status} ${message}` +
      (details ? `\n${JSON.stringify(details, null, 2)}` : "")
  );
}

const versionsIn = (revision) => ((revision && revision.distributionChannels) || []).map((c) => c.crxVersion).filter((v) => parseVersion(v));

async function whereIs(version) {
  const status = await store("GET", `${item()}:fetchStatus`);
  if (status.takenDown) throw new Error(`Google has taken LearnTube down for a policy violation. Read the details in ${DASHBOARD}.`);
  if (status.warned) console.log(`::warning::Google has a policy warning on LearnTube. Read the details in ${DASHBOARD}.`);

  const live = versionsIn(status.publishedItemRevisionStatus);
  if (live.includes(version)) return "live";
  const newer = live.find((v) => isNewer(v, version));
  if (newer) throw new Error(`The store already has v${newer}, which is newer than v${version}. Raise the version in manifest.json and release again.`);

  const submitted = status.submittedItemRevisionStatus;
  const state = submitted && submitted.state;
  const waiting = versionsIn(submitted);
  if (waiting.includes(version)) {
    if (["PENDING_REVIEW", "STAGED", "PUBLISHED", "PUBLISHED_TO_TESTERS"].includes(state)) return "submitted";
    throw new Error(`v${version} was already sent to the store and is now ${state}. Read the reason in ${DASHBOARD}; a fixed copy needs a higher version.`);
  }
  if (["PENDING_REVIEW", "STAGED"].includes(state)) {
    throw new Error(
      `Google still has ${waiting.length ? `v${waiting.join(", v")}` : "another version"} (${state}), so v${version} was not uploaded. ` +
        `Wait for that review to end, or cancel it in ${DASHBOARD}, then press Re-run failed jobs.`
    );
  }
  return "absent";
}

const settled = { live: "live in the store", submitted: "with Google for review" };

async function upload() {
  const version = need("VERSION");
  const zip = readFileSync(need("ZIP_PATH"));
  if (sha256(zip) !== need("SHA256")) throw new Error(`The zip is not the one that was tested: sha256 ${sha256(zip)}, expected ${need("SHA256")}. Nothing was uploaded.`);
  const place = await whereIs(version);
  const earlier = process.env.UPLOADED_SHA256;
  if (settled[place] && !earlier) {
    throw new Error(
      `v${version} is already ${settled[place]}, but this run did not upload it, so it may hold other code. Nothing was uploaded. ` +
        "If that number was used for a rollback or another zip, release again with a higher version. If you uploaded this same zip by hand, there is nothing left to do."
    );
  }
  if (earlier) {
    if (earlier !== need("SHA256")) throw new Error("An earlier try uploaded a different zip. Nothing was uploaded.");
    console.log("An earlier try of this run already uploaded this zip");
    return setOutput("uploaded", "false");
  }

  const answer = await store("POST", `upload/${item()}:upload`, zip);
  let state = answer.uploadState;
  for (let i = 0; /IN_PROGRESS|NOT_FOUND/.test(state) && i < POLLS; i++) {
    console.log(`The store is still processing the zip (${state})`);
    await sleep(every);
    state = (await store("GET", `${item()}:fetchStatus`)).lastAsyncUploadState || "IN_PROGRESS";
  }
  if (state !== "SUCCEEDED") throw new Error(`The store did not accept the zip: the upload ended as ${state}. Nothing was sent for review. ${DASHBOARD} may say more.`);
  if (answer.crxVersion && answer.crxVersion !== version) throw new Error(`The store read version ${answer.crxVersion} from the zip, expected ${version}. Nothing was sent for review.`);
  console.log(`The store holds v${version} (sha256 ${need("SHA256")})`);
  setOutput("uploaded", "true");
}

async function submit() {
  const version = need("VERSION");
  let place = await whereIs(version);
  if (place === "absent") {
    const answer = await store("POST", `${item()}:publish`);
    for (const w of (answer.warningInfo && answer.warningInfo.warnings) || []) console.log(`::warning::The store says: ${w.reason} ${w.description}`);
    if (!["PENDING_REVIEW", "STAGED", "PUBLISHED", "PUBLISHED_TO_TESTERS"].includes(answer.state)) {
      throw new Error(`The store answered ${answer.state || "without a state"} when v${version} was sent for review. Look in ${DASHBOARD}.`);
    }
    for (let i = 0; i < 6 && (place = await whereIs(version)) === "absent"; i++) await sleep(every);
    if (place === "absent") throw new Error(`The store accepted a submission, but does not list v${version} as the version it received. Check it in ${DASHBOARD}.`);
  }
  addSummary(
    place === "live"
      ? `\n## Chrome Web Store\n\nv${version} is live.\n`
      : `\n## Chrome Web Store\n\nv${version} is with Google for review. It goes live by itself when Google accepts it. [Dashboard](${DASHBOARD})\n`
  );
}

await runCommand({ upload, submit });
