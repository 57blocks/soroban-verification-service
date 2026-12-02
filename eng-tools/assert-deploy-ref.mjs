#!/usr/bin/env node
/** Refuses a deploy from a ref that is not an ancestor of every target environment's deploy branch. Pure git, no credentials. */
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
const proofs = [...new Set(targetEnvs.map(deployBranch))].map((branch) => ({
  branch,
  comparedAgainst: requireOnBranch({ sha, branch, subject, act: "deploy", ref: flag(branch) }),
}));

console.log(`── env       ${targetEnvs.join(" ")}`);
console.log(`── commit    ${git("rev-parse", "--short", sha)}`);
for (const { branch, comparedAgainst } of proofs) {
  console.log(`── on ${branch.padEnd(7)}proved against ${comparedAgainst}`);
}

if (inGha && process.env.GITHUB_STEP_SUMMARY) {
  const { appendFileSync } = await import("node:fs");
  const short = git("rev-parse", "--short", sha);
  const lines = proofs.map(({ comparedAgainst }) => `\`${short}\` is an ancestor of ${comparedAgainst}.`);
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Deploy ref\n\n${lines.join("\n\n")}\n\n`);
}
