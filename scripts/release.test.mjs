import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { sha256 } from "./lib/actions.mjs";
import { ROOT } from "./lib/extension.mjs";
import { logEntry, releaseNotes, releaseTitle } from "./lib/release-notes.mjs";

const tmp = mkdtempSync(path.join(os.tmpdir(), "learntube-release-"));
after(() => rmSync(tmp, { recursive: true, force: true }));
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const HEAD = git(ROOT, "rev-parse", "HEAD");
const OTHER = "0123456789012345678901234567890123456789";
const zipBytes = Buffer.from("the tested zip");
const SHA = sha256(zipBytes);
const zipPath = path.join(tmp, "learntube-9.9.9.zip");
writeFileSync(zipPath, zipBytes);

async function serve(handler) {
  const calls = [];
  const server = http.createServer((request, response) => {
    const chunks = [];
    request.on("data", (c) => chunks.push(c));
    request.on("end", () => {
      const body = Buffer.concat(chunks);
      calls.push(`${request.method} ${request.url}`);
      const [status, answer] = handler(request.method, request.url, body, request.headers) || [404, { message: "Not Found" }];
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(answer));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, calls, writes: () => calls.filter((c) => !c.startsWith("GET")), close: () => server.close() };
}

let runs = 0;
function run(script, command, env) {
  const base = path.join(tmp, `run-${runs++}`);
  writeFileSync(`${base}.out`, "");
  writeFileSync(`${base}.md`, "");
  const keep = { PATH: process.env.PATH, HOME: process.env.HOME };
  const all = { ...keep, POLL_SECONDS: "0.01", GITHUB_OUTPUT: `${base}.out`, GITHUB_STEP_SUMMARY: `${base}.md`, ...env };
  return new Promise((resolve) => {
    execFile(process.execPath, [path.join(ROOT, "scripts", script), command], { cwd: ROOT, env: all }, (error, stdout, stderr) =>
      resolve({ code: error ? error.code : 0, text: stdout + stderr, output: readFileSync(`${base}.out`, "utf8"), summary: readFileSync(`${base}.md`, "utf8") })
    );
  });
}

function remoteWith(tags) {
  const dir = mkdtempSync(path.join(tmp, "remote-"));
  git(dir, "init", "-q", "--bare");
  const tree = git(dir, "hash-object", "-w", "-t", "tree", "/dev/null");
  const who = ["-c", "user.name=t", "-c", "user.email=t@example.com"];
  const made = git(dir, ...who, "commit-tree", tree, "-m", "x");
  for (const tag of tags) git(dir, ...who, "tag", "-a", tag, made, "-m", tag);
  return { dir, made };
}

const reviewers = [{ type: "required_reviewers", reviewers: [{ type: "User" }] }];
const guarded = { protection_rules: reviewers, deployment_branch_policy: { custom_branch_policies: true } };

function pretendGitHub({ environment = guarded, releases = [], refuseTag } = {}) {
  const state = { releases, refs: [] };
  return serve((method, url, body, headers) => {
    const at = url.replace("/repos/me/app", "");
    const json = () => JSON.parse(body.toString());
    if (at.startsWith("/environments/")) return environment ? [200, environment] : null;
    if (method === "POST" && at === "/git/refs") {
      if (refuseTag) return [403, { message: "Resource not accessible by integration" }];
      state.refs.push(json());
      return [201, {}];
    }
    if (method === "GET" && at.startsWith("/releases?")) return [200, state.releases];
    if (method === "GET" && at.startsWith("/releases/tags/")) {
      const found = state.releases.find((r) => !r.draft && r.tag_name === at.split("/").pop());
      return found ? [200, found] : null;
    }
    if (method === "POST" && at === "/releases") {
      const made = { id: 7, assets: [], html_url: "https://example.test/r", upload_url: `http://${headers.host}/repos/me/app/upload{?name,label}`, ...json() };
      state.releases.push(made);
      return [201, made];
    }
    if (method === "POST" && at.startsWith("/upload")) {
      state.releases.at(-1).assets.push({ id: 1, name: url.split("name=")[1], state: "uploaded", digest: `sha256:${sha256(body)}` });
      return [201, {}];
    }
    if (method === "DELETE") {
      state.releases.at(-1).assets = [];
      return [204, null];
    }
    if (method === "PATCH") return [200, Object.assign(state.releases.at(-1), json())];
    if (at === "/releases/7") return [200, state.releases.at(-1)];
    return null;
  }).then((server) => Object.assign(server, { state }));
}

const githubEnv = (server, remote, extra) => ({
  GITHUB_API_URL: server.url,
  GITHUB_TOKEN: "t",
  GITHUB_REPOSITORY: "me/app",
  GITHUB_RUN_ID: "42",
  GITHUB_SHA: HEAD,
  RELEASE_REMOTE: remote,
  VERSION: "9.9.9",
  ZIP: "learntube-9.9.9.zip",
  ZIP_PATH: zipPath,
  ZIP_URL: "https://example.test/zip",
  SHA256: SHA,
  ...extra,
});

async function withGitHub(options, tags, use) {
  const server = await pretendGitHub(options);
  const remote = remoteWith(tags);
  try {
    await use(server, (command, extra) => run("release.mjs", command, githubEnv(server, remote.dir, extra)), remote);
  } finally {
    server.close();
  }
}

test("plan skips quietly when the version has a tag or is not the newest", async () => {
  for (const tags of [["v9.9.9"], ["v9.9.8", "v10.0.0"], ["v9.9.9.0"]]) {
    await withGitHub({}, tags, async (server, release) => {
      const result = await release("plan");
      assert.equal(result.code, 0, result.text);
      assert.equal(result.output, "store=false\nrelease=false\n");
      assert.equal(result.summary, "");
      assert.deepEqual(server.calls, []);
    });
  }
});

test("plan offers a newer version, comparing numbers and not text", async () => {
  await withGitHub({}, ["v9.9.8", "v9.10.0-beta", "v9.2.28", "nightly"], async (server, release) => {
    const result = await release("plan");
    assert.equal(result.output, "store=false\nrelease=true\n", result.text);
    for (const part of ["https://example.test/zip", SHA, "9.9.9", "last release was v9.9.8", "**off**"]) assert.ok(result.summary.includes(part), part);
  });
});

test("plan stops when nobody would be asked to approve", async () => {
  const open = [null, { protection_rules: [] }, { protection_rules: reviewers, deployment_branch_policy: null }, { ...guarded, protection_rules: [{ type: "required_reviewers", reviewers: [] }] }];
  for (const environment of open) {
    await withGitHub({ environment }, ["v9.9.8"], async (server, release) => {
      const result = await release("plan");
      assert.equal(result.code, 1, result.text);
      assert.equal(result.output, "");
    });
  }
});

test("plan names the store variables that are missing", async () => {
  await withGitHub({}, ["v9.9.8"], async (server, release) => {
    const result = await release("plan", { STORE_UPLOAD: "true", CHROME_PUBLISHER_ID: "p" });
    assert.equal(result.code, 1);
    assert.match(result.text, /CHROME_EXTENSION_ID, GOOGLE_WORKLOAD_IDENTITY_PROVIDER, GOOGLE_SERVICE_ACCOUNT/);
  });
});

test("publish makes the tag, then the release with the tested zip, and a re-run changes nothing", async () => {
  await withGitHub({}, ["v9.9.8"], async (server, release, remote) => {
    const first = await release("publish");
    assert.equal(first.code, 0, first.text);
    assert.deepEqual(server.state.refs, [{ ref: "refs/tags/v9.9.9", sha: HEAD }]);
    assert.equal(server.state.releases.length, 1);
    assert.equal(server.state.releases[0].draft, false);
    assert.equal(server.state.releases[0].assets[0].digest, `sha256:${SHA}`);

    git(remote.dir, "fetch", "-q", "--update-shallow", ROOT, HEAD);
    git(remote.dir, "tag", "v9.9.9", HEAD);
    const before = server.writes().length;
    const second = await release("publish");
    assert.equal(second.code, 0, second.text);
    assert.equal(server.writes().length, before);
    const again = await release("plan", { GITHUB_RUN_ATTEMPT: "2" });
    assert.equal(again.code, 0, again.text);
    assert.match(again.text, /already released and this re-run built a different zip/);
    server.state.releases[0].assets = [];
    assert.equal((await release("plan", { GITHUB_RUN_ATTEMPT: "2" })).code, 1);
    server.state.releases[0].assets = [{ name: "learntube-9.9.9.zip", state: "uploaded", digest: `sha256:${SHA}` }];
    const waited = await release("wait");
    assert.equal(waited.code, 0, waited.text);
  });
});

test("the store switch is read once and only as the word true", async () => {
  const names = { CHROME_PUBLISHER_ID: "p", CHROME_EXTENSION_ID: "e", GOOGLE_WORKLOAD_IDENTITY_PROVIDER: "w", GOOGLE_SERVICE_ACCOUNT: "s" };
  for (const [value, expected] of [["true", "true"], ["True", "false"], ["", "false"], ["false", "false"]]) {
    await withGitHub({}, ["v9.9.8"], async (server, release) => {
      const result = await release("plan", { ...names, STORE_UPLOAD: value });
      assert.equal(result.output, `store=${expected}\nrelease=true\n`, result.text);
      assert.equal(result.summary.includes("**off**"), expected === "false");
    });
  }
});

test("a refused tag explains the way out and releases nothing", async () => {
  await withGitHub({ refuseTag: true }, ["v9.9.8"], async (server, release) => {
    const result = await release("publish");
    assert.equal(result.code, 1);
    assert.match(result.text, /approve the newest run on main/);
    assert.ok(result.text.includes(`git push origin ${HEAD}:refs/tags/v9.9.9`));
    assert.deepEqual(server.state.releases, []);
  });
});

test("publish finishes a release that stopped halfway through its upload", async () => {
  const draft = { id: 7, tag_name: "v9.9.9", draft: true, html_url: "https://example.test/r", assets: [{ id: 3, name: "learntube-9.9.9.zip", state: "starter" }] };
  await withGitHub({ releases: [draft] }, ["v9.9.8"], async (server, release) => {
    draft.upload_url = `${server.url}/repos/me/app/upload{?name,label}`;
    const result = await release("publish");
    assert.equal(result.code, 0, result.text);
    assert.equal(server.state.releases.length, 1);
    assert.equal(draft.draft, false);
    assert.equal(draft.assets.length, 1);
  });
});

test("publish never touches anything when it should stop", async () => {
  const otherZip = { id: 7, tag_name: "v9.9.9", draft: false, html_url: "u", assets: [{ id: 3, name: "learntube-9.9.9.zip", state: "uploaded", digest: "sha256:ffff" }] };
  const cases = [
    [["v9.9.8", "v10.0.0"], {}, {}, /v10\.0\.0 was released while/],
    [["v9.9.9"], {}, {}, /already exists at another commit/],
    [["v9.9.8"], {}, { SHA256: OTHER }, /is not the zip that was tested/],
  ];
  for (const [tags, options, extra, message] of cases) {
    await withGitHub(options, tags, async (server, release) => {
      const result = await release("publish", extra);
      assert.equal(result.code, 1);
      assert.match(result.text, message);
      assert.deepEqual(server.writes(), []);
    });
  }
  await withGitHub({ releases: [otherZip] }, ["v9.9.8"], async (server, release) => {
    const result = await release("publish");
    assert.match(result.text, /already holds a different/);
    assert.deepEqual(server.writes(), ["POST /repos/me/app/git/refs"]);
  });
});

const live = (version) => ({ publishedItemRevisionStatus: { state: "PUBLISHED", distributionChannels: [{ crxVersion: version, deployPercentage: 100 }] } });
const sent = (version, state) => ({ submittedItemRevisionStatus: { state, distributionChannels: [{ crxVersion: version }] } });

function pretendStore({ status = live("9.9.8"), uploadStates = ["SUCCEEDED"], uploadError, publishError, publishState = "PENDING_REVIEW" } = {}) {
  const state = { status, uploaded: null, left: [...uploadStates] };
  return serve((method, url, body, headers) => {
    assert.equal(headers.authorization, "Bearer secret");
    if (url === "/v2/publishers/pub/items/ext:fetchStatus") return [200, { ...state.status, ...(state.uploaded ? { lastAsyncUploadState: state.left.length > 1 ? state.left.shift() : state.left[0] } : {}) }];
    if (method === "POST" && url === "/upload/v2/publishers/pub/items/ext:upload") {
      if (uploadError) return uploadError;
      state.uploaded = sha256(body);
      const now = state.left.length > 1 ? state.left.shift() : state.left[0];
      return [200, { uploadState: now, ...(now === "SUCCEEDED" ? { crxVersion: "9.9.9" } : {}) }];
    }
    if (method === "POST" && url === "/v2/publishers/pub/items/ext:publish") {
      if (publishError) return publishError;
      state.status = { ...state.status, ...sent("9.9.9", publishState) };
      return [200, { state: publishState }];
    }
    return null;
  }).then((server) => Object.assign(server, { state }));
}

async function withStore(options, use) {
  const server = await pretendStore(options);
  const env = { WEB_STORE_API: server.url, WEB_STORE_TOKEN: "secret", CHROME_PUBLISHER_ID: "pub", CHROME_EXTENSION_ID: "ext", VERSION: "9.9.9", ZIP_PATH: zipPath, SHA256: SHA };
  try {
    await use(server, (command, extra) => run("webstore.mjs", command, { ...env, ...extra }));
  } finally {
    server.close();
  }
}

test("the store gets the tested zip once it has finished processing, and one submission", async () => {
  await withStore({ uploadStates: ["IN_PROGRESS", "IN_PROGRESS", "SUCCEEDED"] }, async (server, store) => {
    const upload = await store("upload");
    assert.equal(upload.output, "uploaded=true\n", upload.text);
    assert.equal(server.state.uploaded, SHA);
    const submit = await store("submit");
    assert.equal(submit.code, 0, submit.text);
    assert.match(submit.summary, /with Google for review/);
    assert.equal(server.writes().length, 2);
    for (const command of ["upload", "submit"]) assert.equal((await store(command, { UPLOADED_SHA256: SHA })).code, 0);
    assert.equal(server.writes().length, 2);
  });
});

test("a re-run after a failed submission does not upload again", async () => {
  await withStore({}, async (server, store) => {
    const upload = await store("upload", { UPLOADED_SHA256: SHA });
    assert.equal(upload.output, "uploaded=false\n", upload.text);
    assert.deepEqual(server.writes(), []);
    assert.equal((await store("submit")).code, 0);
    assert.deepEqual(server.writes(), ["POST /v2/publishers/pub/items/ext:publish"]);
  });
});

test("the store upload stops before sending anything when it should", async () => {
  const cases = [
    [{ status: { ...live("9.9.7"), ...sent("9.9.8", "PENDING_REVIEW") } }, {}, /still has v9\.9\.8/],
    [{ status: live("10.0.0") }, {}, /already has v10\.0\.0/],
    [{ status: { ...live("9.9.8"), ...sent("9.9.9", "REJECTED") } }, {}, /now REJECTED/],
    [{ status: { ...live("9.9.8"), takenDown: true } }, {}, /taken LearnTube down/],
    [{}, { SHA256: OTHER }, /not the one that was tested/],
    [{ status: live("9.9.9") }, {}, /already live in the store, but this run did not upload it/],
    [{ status: { ...live("9.9.8"), ...sent("9.9.9", "PENDING_REVIEW") } }, {}, /already with Google for review, but/],
  ];
  for (const [options, extra, message] of cases) {
    await withStore(options, async (server, store) => {
      const result = await store("upload", extra);
      assert.equal(result.code, 1);
      assert.match(result.text, message);
      assert.deepEqual(server.writes(), []);
    });
  }
});

test("a rejected old submission does not block a newer version", async () => {
  await withStore({ status: { ...live("9.9.7"), ...sent("9.9.8", "REJECTED") } }, async (server, store) => {
    assert.equal((await store("upload")).output, "uploaded=true\n");
    assert.equal((await store("submit")).code, 0);
  });
});

test("the store's own error is shown and fails the job", async () => {
  const refusal = [400, { error: { status: "FAILED_PRECONDITION", message: "Fill in the privacy tab", details: [{ reason: "PRIVACY" }] } }];
  await withStore({ uploadError: refusal }, async (server, store) => {
    const result = await store("upload", { GITHUB_ACTIONS: "true" });
    assert.equal(result.code, 1);
    assert.match(result.text, /::error::.*Fill in the privacy tab.*PRIVACY/);
    assert.match(result.summary, /Fill in the privacy tab/);
  });
  await withStore({ publishError: refusal }, async (server, store) => assert.match((await store("submit")).text, /refused publish: 400 FAILED_PRECONDITION Fill in/));
  await withStore({ uploadStates: ["IN_PROGRESS", "FAILED"] }, async (server, store) => assert.match((await store("upload")).text, /ended as FAILED/));
  await withStore({ publishState: "REJECTED" }, async (server, store) => assert.equal((await store("submit")).code, 1));
});

test("release notes come from UPDATE.md's entry", () => {
  const log = "## Shipped so far\n\n- **v9.9.9** (1 May 2027) — One line\n  goes on, see [this](docs/A.md) by @someone and `@code`.\n  - a point\n    **bold** and\n    #12\n\n  More.\n- **v9.9.8** — Old\n";
  assert.equal(logEntry(log, "9.9.9"), "One line goes on, see [this](docs/A.md) by @someone and `@code`.\n- a point **bold** and #12\n\nMore.");
  assert.equal(logEntry(log, "9.9"), "");
  assert.equal(logEntry(log, "9.9.8"), "Old");
  const notes = releaseNotes({ log, version: "9.9.9", repository: "me/app", server: "https://github.com", zip: "a.zip", sha256: "s", runUrl: "u" });
  assert.match(notes, /\(https:\/\/github\.com\/me\/app\/blob\/v9\.9\.9\/docs\/A\.md\) by `@someone` and `@code`/);
  assert.equal(releaseTitle("v9.9.9 — faster (#12)", "9.9.9"), "v9.9.9 — faster");
  assert.equal(releaseTitle("Tidy up (#12)", "9.9.9"), "v9.9.9");
  assert.equal(releaseTitle("v9.9.90 — x", "9.9.9"), "v9.9.9");
});
