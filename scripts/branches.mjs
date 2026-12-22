#!/usr/bin/env node
import { spawnSync } from "node:child_process";

const MAIN = "origin/main";
const SKIP = new Set(["main"]);

function git(...args) {
  const r = spawnSync("git", args, { encoding: "utf8" });
  return { ok: r.status === 0, status: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}

const lines = (text) => text.split("\n").filter(Boolean);
const clashes = (a, b) => {
  const r = git("merge-tree", "--write-tree", "--name-only", "--no-messages", a, b);
  if (r.status > 1) throw new Error(r.err);
  return r.ok ? [] : lines(r.out).slice(1);
};

const fetched = git("fetch", "--prune", "origin");
if (!fetched.ok) console.log(`note: could not fetch, so ${MAIN} may be old (${fetched.err.split("\n")[0]})`);

const worktrees = new Map();
let folder = "";
for (const line of lines(git("worktree", "list", "--porcelain").out)) {
  if (line.startsWith("worktree ")) folder = line.slice(9);
  if (line.startsWith("branch refs/heads/")) worktrees.set(line.slice(18), folder);
}

const mainTrees = new Map(
  lines(git("log", "-60", "--format=%T %h", MAIN).out).map((l) => l.split(" "))
);
const ahead = lines(git("for-each-ref", "--format=%(refname:short)", "refs/heads").out).filter(
  (b) => !SKIP.has(b) && git("rev-list", "--count", `${MAIN}..${b}`).out !== "0"
);
const merged = ahead.filter((b) => mainTrees.has(git("rev-parse", `${b}^{tree}`).out));
const branches = ahead.filter((b) => !merged.includes(b));
if (merged.length) console.log(`Already in ${MAIN}, nothing left to merge: ${merged.join(", ")}`);

let trouble = 0;
for (const branch of branches) {
  const [behind, own] = git("rev-list", "--left-right", "--count", `${MAIN}...${branch}`).out.split("\t");
  const copy = lines(git("log", "--format=%T %h", `${MAIN}..${branch}`).out)
    .map((l) => l.split(" "))
    .find(([tree]) => mainTrees.has(tree));
  const files = clashes(MAIN, branch);
  const where = worktrees.get(branch);
  console.log(`\n${branch}: ${own} ahead, ${behind} behind ${MAIN}${where ? `\n  folder: ${where}` : ""}`);
  if (copy) {
    trouble++;
    console.log(`  FIX  ${copy[1]} is an old copy of ${mainTrees.get(copy[0])}, which main already has as one squashed commit`);
    console.log(`       run: git rebase --onto ${MAIN} ${copy[1]} ${branch}`);
  }
  if (files.length) {
    trouble++;
    console.log(`  CLASH with ${MAIN}: ${files.join(", ")}`);
    if (!copy) console.log(`       bring it up to date now, before more work: git rebase ${MAIN} ${branch}`);
  }
  if (!copy && !files.length) console.log(behind === "0" ? "  ok" : "  ok, merges cleanly");
}

for (let i = 0; i < branches.length; i++)
  for (let j = i + 1; j < branches.length; j++) {
    const files = clashes(branches[i], branches[j]);
    if (!files.length) continue;
    console.log(`\nnote: ${branches[i]} and ${branches[j]} change the same lines in ${files.join(", ")}; whichever merges second must be updated first`);
  }

console.log(trouble ? `\n${trouble} problem(s) to fix before merging anything.` : "\nEvery branch merges cleanly.");
if (trouble) process.exitCode = 1;
