import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const DOCKERFILE = fileURLToPath(new URL("../../../docker/composer.Dockerfile", import.meta.url));

describe("the composer image's docker CLI", () => {
  it("is installed by name, because Debian 13's docker.io only recommends it", () => {
    const install = /apt-get install[^\n]*--no-install-recommends ([^\\\n]*)/.exec(readFileSync(DOCKERFILE, "utf8"));
    expect(install?.[1]?.trim().split(/\s+/)).toContain("docker-cli");
  });
});
