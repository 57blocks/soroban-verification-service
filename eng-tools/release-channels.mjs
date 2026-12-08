/** The release channel table, and the git proof a release depends on. */
import { execFileSync } from "node:child_process";

export const STABLE = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
export const PRERELEASE = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*)$/;

export const ENVIRONMENT_CHANNELS = {
  dev: { channel: "dev", dist_tag: "dev", severity: "warn" },
  staging: { channel: "staging", dist_tag: "staging", severity: "error" },
};

export const UNBUILT_ENVIRONMENT_CHANNELS = {
  prod: { channel: "stable", dist_tag: "latest", severity: "error" },
};

/** Paths the tarball is built from: tsup bundles `packages/core` and `packages/storage-layout` into `dist`. */
export const SDK_SURFACE = ["clients/sdk", "packages/core", "packages/storage-layout"];

export const inGha = Boolean(process.env.GITHUB_ACTIONS);

export function git(...args) {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

export function sdkSurfaceDiff(from, to) {
  return git("diff", "--name-only", `${from}..${to}`, "--", ...SDK_SURFACE).split("\n").filter(Boolean);
}

export function isCommitPresent(commit) {
  try {
    git("rev-parse", "--verify", `${commit}^{commit}`);
    return true;
  } catch {
    return false;
  }
}

export function fail(reason) {
  console.log(inGha ? `::error::${reason}` : `  ✗ ${reason}`);
  process.exit(1);
}

/** `null` binds an environment to no branch: on this branch only prod's code is pinned to one, and the caller's own gate decides what dev and staging may run. */
export const DEPLOY_BRANCHES = { dev: null, staging: null, prod: "production" };

/** The branch an environment deploys from, or `null` when it is bound to none. An unknown environment is refused. */
export function deployBranch(env) {
  if (!Object.hasOwn(DEPLOY_BRANCHES, env)) {
    fail(`${env} is not a known environment — known: ${Object.keys(DEPLOY_BRANCHES).join(", ")}. Add it to DEPLOY_BRANCHES`);
  }
  return DEPLOY_BRANCHES[env];
}

function verifiedCommit(ref) {
  try {
    git("rev-parse", "--verify", `${ref}^{commit}`);
    return ref;
  } catch {
    return null;
  }
}

export function branchRef(branch, explicit) {
  if (explicit) return explicit;

  const slug = process.env.GITHUB_REPOSITORY;
  if (slug) {
    for (const remote of git("remote").split("\n").filter(Boolean)) {
      if (git("remote", "get-url", remote).includes(slug)) return verifiedCommit(`${remote}/${branch}`);
    }
  }

  return verifiedCommit(`origin/${branch}`) ?? verifiedCommit(branch);
}

export function requireOnBranch({ sha, branch, subject, act, ref: explicitRef }) {
  const ref = branchRef(branch, explicitRef);
  if (!ref) {
    fail(`cannot resolve ${branch}, so ${subject} could not be proved to ${act} reviewed code — fetch it before this step`);
  }
  const comparedAgainst = `${ref} (${git("rev-parse", "--short", ref)})`;
  try {
    git("merge-base", "--is-ancestor", sha, ref);
  } catch {
    fail(
      `${subject} points at ${sha.slice(0, 7)}, which is not an ancestor of ${comparedAgainst} — a ${act} is ` +
        `cut from ${branch}, never from another branch. Pass \`--${branch} <ref>\` if this checkout compares against the wrong remote`,
    );
  }
  return comparedAgainst;
}

export function requireOnMain({ sha, subject, act, main: explicitMain }) {
  return requireOnBranch({ sha, branch: "main", subject, act, ref: explicitMain });
}
