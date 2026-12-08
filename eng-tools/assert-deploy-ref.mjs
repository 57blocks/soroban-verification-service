#!/usr/bin/env node
/** Refuses a deploy from a ref that is not an ancestor of the deploy branch of each target environment that has one. Pure git, no credentials. */
import { deployBranch, fail, git, inGha, requireOnBranch } from "./release-channels.mjs";

const tryGit = (...args) => {
  try {
    return git(...args);
  } catch {
    return null;
  }
};

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at === -1 ? fallback : args[at + 1];
};

const targetEnvs = [...new Set(flag("env", process.env.SCVS_ENV ?? "dev").split(/\s+/).filter(Boolean))];
if (targetEnvs.length === 0) fail("no environment to check: pass --env with one or more space-separated names");
// Under `workflow_call` GITHUB_SHA names the caller's commit, so the checkout's HEAD comes first.
const sha = flag("sha") ?? tryGit("rev-parse", "HEAD") ?? process.env.GITHUB_SHA;
if (!sha) fail("no commit to check: pass --sha, or run this where a checkout or GITHUB_SHA exists");

const subject = `the ${targetEnvs.join(" + ")} deploy`;
// Every name is looked up first, so an unknown environment is refused even beside an unbound one.
const branches = targetEnvs.map(deployBranch);
const unbound = targetEnvs.filter((_, at) => branches[at] === null);
const proofs = [...new Set(branches.filter((branch) => branch !== null))].map((branch) => ({
  branch,
  comparedAgainst: requireOnBranch({ sha, branch, subject, act: "deploy", ref: flag(branch) }),
}));

console.log(`── env       ${targetEnvs.join(" ")}`);
console.log(`── commit    ${git("rev-parse", "--short", sha)}`);
if (unbound.length) console.log(`── unbound   ${unbound.join(" ")} (no deploy branch to prove against)`);
for (const { branch, comparedAgainst } of proofs) {
  console.log(`── on ${branch}  proved against ${comparedAgainst}`);
}

if (inGha && process.env.GITHUB_STEP_SUMMARY) {
  const { appendFileSync } = await import("node:fs");
  const short = git("rev-parse", "--short", sha);
  const lines = proofs.map(({ comparedAgainst }) => `\`${short}\` is an ancestor of ${comparedAgainst}.`);
  if (unbound.length) lines.push(`${unbound.join(", ")}: bound to no deploy branch, so \`${short}\` was not compared against one.`);
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Deploy ref\n\n${lines.join("\n\n")}\n\n`);
}
