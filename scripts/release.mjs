#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { addSummary, need, runCommand, setOutput, sha256, sleep } from "./lib/actions.mjs";
import { ROOT, readText } from "./lib/extension.mjs";
import { releaseNotes, releaseTitle } from "./lib/release-notes.mjs";
import { isNewer, parseVersion } from "./lib/version.mjs";

const ENVIRONMENT = "chrome-web-store";
const STORE_VARIABLES = ["CHROME_PUBLISHER_ID", "CHROME_EXTENSION_ID", "GOOGLE_WORKLOAD_IDENTITY_PROVIDER", "GOOGLE_SERVICE_ACCOUNT"];
const server = process.env.GITHUB_SERVER_URL || "https://github.com";
const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" });
const runUrl = () => `${server}/${need("GITHUB_REPOSITORY")}/actions/runs/${need("GITHUB_RUN_ID")}`;

async function github(method, target, { body, accept = "application/vnd.github+json", type, missingIsNull } = {}) {
  const url = /^https?:/.test(target) ? target : `${need("GITHUB_API_URL")}/repos/${need("GITHUB_REPOSITORY")}${target}`;
  const isBytes = Buffer.isBuffer(body);
  const response = await fetch(url, {
    method,
    headers: {
      accept,
      authorization: `Bearer ${need("GITHUB_TOKEN")}`,
      "x-github-api-version": "2022-11-28",
      ...(body ? { "content-type": type || "application/json" } : {}),
    },
    body: body && !isBytes ? JSON.stringify(body) : body,
  });
  if (missingIsNull && response.status === 404) return null;
  if (!response.ok) throw new Error(`GitHub refused ${method} ${new URL(url).pathname}: ${response.status} ${(await response.text()).slice(0, 600)}`);
  if (accept === "application/octet-stream") return Buffer.from(await response.arrayBuffer());
  return response.status === 204 ? null : response.json();
}

function versionTags() {
  const tags = new Map();
  for (const line of git("ls-remote", "--tags", process.env.RELEASE_REMOTE || "origin").split("\n")) {
    const [, commit, version] = /^([0-9a-f]{40})\trefs\/tags\/v([^^]+?)(?:\^\{\})?$/.exec(line) || [];
    if (version && parseVersion(version)) tags.set(version, commit);
  }
  return tags;
}

const newestOf = (versions) => [...versions].reduce((newest, v) => (!newest || isNewer(v, newest) ? v : newest), "");

function stopIfOvertaken(version, tags) {
  const newest = newestOf(tags.keys());
  if (newest && isNewer(newest, version)) {
    throw new Error(`v${newest} was released while v${version} was waiting, so v${version} is out of date. Nothing more was done for it.`);
  }
}

async function checkEnvironment() {
  const environment = await github("GET", `/environments/${ENVIRONMENT}`, { missingIsNull: true });
  const steps = "See docs/RELEASE-SETUP.md, part 1. Then press Re-run failed jobs.";
  if (!environment) throw new Error(`The "${ENVIRONMENT}" environment does not exist, so nobody would be asked to approve. ${steps}`);
  const reviewers = (environment.protection_rules || []).filter((r) => r.type === "required_reviewers").flatMap((r) => r.reviewers || []);
  if (!reviewers.length) throw new Error(`The "${ENVIRONMENT}" environment has no required reviewer, so nobody would be asked to approve. ${steps}`);
  if (!environment.deployment_branch_policy) throw new Error(`The "${ENVIRONMENT}" environment accepts every branch; it must allow only main. ${steps}`);
}

async function plan() {
  const version = need("VERSION");
  const commit = need("GITHUB_SHA");
  const tags = versionTags();
  const newest = newestOf(tags.keys());
  if (tags.has(version) || (newest && !isNewer(version, newest))) {
    console.log(tags.has(version) ? `v${version} is already released.` : `v${version} is older than v${newest}.`);
    if (tags.get(version) === commit && Number(process.env.GITHUB_RUN_ATTEMPT) > 1) {
      const byHand = "finish it by hand (UPDATE.md, \"Releasing by hand\")";
      const release = await github("GET", `/releases/tags/v${version}`, { missingIsNull: true });
      if (!release || !(release.assets || []).some((a) => a.name === need("ZIP") && a.state === "uploaded")) {
        throw new Error(`v${version} is tagged, but its GitHub release is not complete, and re-running every job built a different zip. Use the zip from this run's first attempt and ${byHand}.`);
      }
      console.log(`::notice::v${version} is already released and this re-run built a different zip, so it changes nothing. If the store upload is still missing, ${byHand} with the zip from the GitHub release.`);
    }
    setOutput("store", "false");
    return setOutput("release", "false");
  }

  await checkEnvironment();
  const storeOn = process.env.STORE_UPLOAD === "true";
  const missing = storeOn ? STORE_VARIABLES.filter((name) => !process.env[name]) : [];
  if (missing.length) throw new Error(`The store upload is switched on, but these repository variables are empty: ${missing.join(", ")}. See docs/RELEASE-SETUP.md, part 4.`);

  const zip = need("ZIP");
  const notes = notesFor(version, zip, need("SHA256"));
  addSummary(
    [
      `## v${version} is ready to test`,
      "",
      `1. **[Download ${zip}](${need("ZIP_URL")})** and unzip it.`,
      "2. In `chrome://extensions`, turn on Developer mode, press **Load unpacked** and pick the unzipped folder. Switch any other LearnTube off.",
      "3. Refresh YouTube and try it.",
      "4. Come back here and press **Review deployments**, then **Approve and deploy** or **Reject**.",
      "",
      "| | |",
      "| --- | --- |",
      `| Version | ${version} (the last release was ${newest ? `v${newest}` : "none"}) |`,
      `| Commit | ${commit} |`,
      `| sha256 of the zip | \`${need("SHA256")}\` |`,
      `| Approving makes | the tag \`v${version}\` and a GitHub release |`,
      `| Chrome Web Store | ${storeOn ? "this zip is uploaded and sent to Google for review" : "**off**: upload the zip by hand"} |`,
      "",
      `<details><summary>Release notes: ${releaseTitle(git("log", "-1", "--format=%s", commit), version)}</summary>\n\n${notes}\n\n</details>`,
      "",
    ].join("\n")
  );
  setOutput("store", String(storeOn));
  setOutput("release", "true");
}

async function makeTag(tag, commit) {
  try {
    await github("POST", "/git/refs", { body: { ref: `refs/tags/${tag}`, sha: commit } });
  } catch (e) {
    if (!/: 40[34] /.test(e.message)) throw e;
    throw new Error(
      `${e.message}\n\nGitHub refuses this when a workflow file on main changed after this version was merged. Nothing was released. Do one of these:\n` +
        `- approve the newest run on main instead: it offers ${tag} again, with that change in it\n` +
        `- or push the tag yourself, then press Re-run failed jobs: git push origin ${commit}:refs/tags/${tag}`,
      { cause: e }
    );
  }
}

function notesFor(version, zip, digest) {
  return releaseNotes({ log: readText("UPDATE.md"), version, repository: need("GITHUB_REPOSITORY"), server, zip, sha256: digest, runUrl: runUrl() });
}

async function assetDigest(asset) {
  if (asset.digest) return asset.digest.replace(/^sha256:/, "");
  return sha256(await github("GET", asset.url, { accept: "application/octet-stream" }));
}

async function checkAsset(release, name, expected) {
  const asset = (release.assets || []).find((a) => a.name === name && a.state === "uploaded");
  if (!asset) return false;
  const found = await assetDigest(asset);
  if (found !== expected) throw new Error(`${release.html_url} already holds a different ${name} (sha256 ${found}, expected ${expected}). It was left as it is.`);
  return true;
}

async function publish() {
  const version = need("VERSION");
  const commit = need("GITHUB_SHA");
  const expected = need("SHA256");
  const zipPath = need("ZIP_PATH");
  const zip = path.basename(zipPath);
  const bytes = readFileSync(zipPath);
  if (sha256(bytes) !== expected) throw new Error(`${zip} is not the zip that was tested: sha256 ${sha256(bytes)}, expected ${expected}.`);

  const tag = `v${version}`;
  const tags = versionTags();
  stopIfOvertaken(version, tags);
  if (!tags.has(version)) {
    await makeTag(tag, commit);
    console.log(`Created the tag ${tag} at ${commit}`);
  } else if (tags.get(version) !== commit) {
    throw new Error(`The tag ${tag} already exists at another commit (${tags.get(version)}). It was left as it is.`);
  } else console.log(`The tag ${tag} is already at this commit`);

  let release = (await github("GET", "/releases?per_page=100")).find((r) => r.tag_name === tag);
  if (!release) {
    release = await github("POST", "/releases", {
      body: {
        tag_name: tag,
        name: releaseTitle(git("log", "-1", "--format=%s", commit), version),
        body: notesFor(version, zip, expected),
        draft: true,
      },
    });
    console.log("Created the release as a draft");
  }
  if (!(await checkAsset(release, zip, expected))) {
    for (const broken of (release.assets || []).filter((a) => a.name === zip)) await github("DELETE", `/releases/assets/${broken.id}`);
    await github("POST", `${release.upload_url.replace(/\{.*$/, "")}?name=${encodeURIComponent(zip)}`, { body: bytes, type: "application/zip" });
    release = await github("GET", `/releases/${release.id}`);
    if (!(await checkAsset(release, zip, expected))) throw new Error(`GitHub did not keep ${zip} on the release.`);
    console.log(`Attached ${zip}`);
  }
  if (release.draft) release = await github("PATCH", `/releases/${release.id}`, { body: { draft: false, make_latest: "true" } });
  addSummary(`\n## Released on GitHub\n\n[${tag}](${release.html_url}), with \`${zip}\` attached (sha256 \`${expected}\`).\n`);
}

async function wait() {
  const version = need("VERSION");
  const zip = need("ZIP");
  const every = Number(process.env.POLL_SECONDS || 5);
  for (let i = 0; i < 120; i++) {
    const release = await github("GET", `/releases/tags/v${version}`, { missingIsNull: true });
    if (release && (await checkAsset(release, zip, need("SHA256")))) {
      stopIfOvertaken(version, versionTags());
      return console.log(`${release.html_url} holds the tested zip`);
    }
    await sleep(every);
  }
  throw new Error(`The GitHub release v${version} did not appear, so nothing was sent to the store. Fix the "Tag and release" job, then press Re-run failed jobs.`);
}

await runCommand({ plan, publish, wait });
