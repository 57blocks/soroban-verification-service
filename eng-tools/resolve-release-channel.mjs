#!/usr/bin/env node
/** Decides what a git ref releases: main → dev, `vX.Y.Z-<pre>` → staging, `vX.Y.Z` → stable, else nothing. Each is proved against its channel's deploy branch. */
import { appendFileSync } from "node:fs";
import { PRERELEASE, SDK_SURFACE, STABLE, fail, git, releaseBranch, requireOnBranch } from "./release-channels.mjs";

function argOf(name) {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? undefined : process.argv[at + 1];
}

function dispatchRef() {
  if ((argOf("event") ?? process.env.EVENT_NAME ?? "") !== "workflow_dispatch") return null;
  const version = (process.env.DISPATCH_VERSION ?? "").trim();
  if (!version) return null;
  return `refs/tags/${version.startsWith("v") ? version : `v${version}`}`;
}

function dispatchCommit() {
  if ((argOf("event") ?? process.env.EVENT_NAME ?? "") !== "workflow_dispatch") return null;
  const commit = (process.env.DISPATCH_COMMIT ?? "").trim();
  if (!commit) return null;
  try {
    return git("rev-parse", "--verify", `${commit}^{commit}`);
  } catch {
    fail(`\`commit\` was set to ${commit}, which is not a commit in this repository`);
  }
}

const ref = argOf("ref") ?? dispatchRef() ?? process.env.GITHUB_REF ?? `refs/heads/${git("rev-parse", "--abbrev-ref", "HEAD")}`;
const sha = argOf("sha") ?? dispatchCommit() ?? process.env.GITHUB_SHA ?? git("rev-parse", "HEAD");
const short = sha.slice(0, 7);
let comparedAgainst = "";
let provedBranch = "";
let changeReason = "";

const NO_PARENT = /^0{40}$/;

/** `github.event.before` is all zeros on a force-push or a new branch; the first parent is the fallback. */
function pushedRange() {
  const before = (argOf("since") ?? process.env.PUSH_BEFORE ?? "").trim();
  for (const candidate of [before, `${sha}^`]) {
    if (!candidate || NO_PARENT.test(candidate)) continue;
    try {
      return `${git("rev-parse", "--verify", `${candidate}^{commit}`)}..${sha}`;
    } catch {
    }
  }
  return null;
}

function sdkChanged() {
  if ((argOf("event") ?? process.env.EVENT_NAME ?? "") === "workflow_dispatch") {
    changeReason = "dispatched by hand, so the change gate is bypassed";
    return true;
  }

  const range = pushedRange();
  if (!range) {
    changeReason = "no previous commit to compare against, so nothing is assumed unchanged";
    return true;
  }

  const touched = git("diff", "--name-only", range, "--", ...SDK_SURFACE);
  if (!touched) {
    changeReason = `no change under ${SDK_SURFACE.join(", ")} in ${range.replace("..", " .. ")}`;
    return false;
  }
  const files = touched.split("\n").filter(Boolean);
  changeReason = `${files.length} file(s) changed under the SDK surface, including ${files[0]}`;
  return true;
}

/** Stable tags only: an open `v0.1.2-rc.1` must not move dev builds to `0.1.3`. */
function highestStableTag() {
  let listed;
  try {
    listed = git("tag", "--list", "v*", "--sort=-v:refname");
  } catch {
    return null;
  }
  return listed.split("\n").find((tag) => STABLE.test(tag)) ?? null;
}

/** `g` keeps an all-digit sha from being an invalid semver identifier; the count first keeps builds ordered. */
function devVersion() {
  const base = highestStableTag();
  const [, major, minor, patch] = base ? STABLE.exec(base) : [null, "0", "0", "0"];
  const next = `${major}.${minor}.${Number(patch) + 1}`;
  const count = base ? git("rev-list", "--count", `${base}..${sha}`) : git("rev-list", "--count", sha);
  return `${next}-dev.${count}.g${short}`;
}

function proveOnReleaseBranch(channel, subject) {
  provedBranch = releaseBranch(channel);
  comparedAgainst = requireOnBranch({ sha, branch: provedBranch, subject, act: "release", ref: argOf(provedBranch) });
}

function resolve() {
  if (ref === "refs/heads/main") {
    const changed = sdkChanged();
    if (changed) proveOnReleaseBranch("dev", "the dev prerelease");
    return {
      channel: "dev",
      version: changed ? devVersion() : "",
      dist_tag: changed ? "dev" : "",
      publish_sdk: changed ? "true" : "false",
      publish_assets: "false",
    };
  }

  if (!ref.startsWith("refs/tags/")) {
    return { channel: "none", version: "", dist_tag: "", publish_sdk: "false", publish_assets: "false" };
  }

  const tag = ref.slice("refs/tags/".length);

  if (STABLE.test(tag)) {
    proveOnReleaseBranch("stable", tag);
    return { channel: "stable", version: tag.slice(1), dist_tag: "latest", publish_sdk: "true", publish_assets: "true" };
  }

  const pre = PRERELEASE.exec(tag);
  if (!pre) {
    fail(`${tag} is not a release tag: a release tag is \`vX.Y.Z\` or \`vX.Y.Z-<prerelease>\`, strict semver`);
  }
  if (/^dev(\.|$)/.test(pre[4])) {
    fail(`${tag} claims the \`dev\` prerelease, which only a main push may mint — tag \`-rc.N\` for the staging channel`);
  }
  proveOnReleaseBranch("staging", tag);
  return { channel: "staging", version: tag.slice(1), dist_tag: "staging", publish_sdk: "true", publish_assets: "true" };
}

const resolved = { ...resolve(), ref, sha };

if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(resolved).map(([k, v]) => `${k}=${v}`).join("\n") + "\n");
}

console.log(`── ref        ${ref}`);
console.log(`── commit     ${short}`);
console.log(`── channel    ${resolved.channel}`);
console.log(
  resolved.publish_sdk === "true"
    ? `── publishes  soroban-verification-client@${resolved.version} under dist-tag \`${resolved.dist_tag}\``
    : `── publishes  nothing${resolved.channel === "dev" ? " — the SDK is unchanged" : ": this ref releases neither the SDK nor release assets"}`,
);
if (changeReason) console.log(`── sdk gate   ${changeReason}`);

if (process.env.GITHUB_STEP_SUMMARY && resolved.publish_sdk !== "true") {
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    `### 🚫 no SDK publish — channel \`${resolved.channel}\`\n\n${changeReason || "this ref releases nothing"}\n\n`,
  );
}
if (comparedAgainst) console.log(`── branch     ${provedBranch}, proved against ${comparedAgainst}`);
if (resolved.publish_assets === "true") console.log("── assets     the OpenAPI specifications are attached to the GitHub release");
