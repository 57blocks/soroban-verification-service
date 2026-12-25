import { readdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CURRENT_COMPOSE_TEMPLATE_VERSION } from "@scvs/core";
import { loadCompositionTemplate } from "../src/modules/composer/template.js";

const TEMPLATE_ROOT = fileURLToPath(new URL("../../../docker/composed-environments", import.meta.url));

/** Read synchronously at module scope because `describe.each` needs the list before any test runs. */
const TEMPLATE_VERSIONS: string[] = readdirSync(TEMPLATE_ROOT, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

describe("the composition templates this repository ships", () => {
  it("ships the version CURRENT_COMPOSE_TEMPLATE_VERSION names", async () => {
    expect(TEMPLATE_VERSIONS).toContain(CURRENT_COMPOSE_TEMPLATE_VERSION);
  });

  it("composes on linux/amd64, with every architecture-specific pin naming that architecture", async () => {
    const template = await loadCompositionTemplate(TEMPLATE_ROOT, CURRENT_COMPOSE_TEMPLATE_VERSION);
    expect(template.platform).toBe("linux/amd64");
    expect(template.rustup.targetTriple).toBe("x86_64-unknown-linux-gnu");
    expect(template.stellarCli.assetTargetTriple).toBe("x86_64-unknown-linux-gnu");
    for (const library of template.runtimeLibraries) expect(library.url).toMatch(/_amd64\.deb$/);
  });

  it("loads every shipped template through the real loader, pins and all", async () => {
    for (const version of TEMPLATE_VERSIONS) {
      await expect(loadCompositionTemplate(TEMPLATE_ROOT, version)).resolves.toMatchObject({
        templateVersion: version,
      });
    }
  });

  describe.each(TEMPLATE_VERSIONS)("%s", (version) => {
    it("declares the same template_version as its directory name", async () => {
      const template = await loadCompositionTemplate(TEMPLATE_ROOT, version);
      expect(template.templateVersion).toBe(version);
    });

    it("labels the image with its own version, not the one it was copied from", async () => {
      const dockerfile = await readFile(join(TEMPLATE_ROOT, version, "Dockerfile"), "utf8");
      expect(dockerfile).toContain(`org.stellar.scvs.template-version="${version}"`);
    });

    it("installs exactly the runtime libraries it pins", async () => {
      const template = await loadCompositionTemplate(TEMPLATE_ROOT, version);
      const dockerfile = await readFile(join(TEMPLATE_ROOT, version, "Dockerfile"), "utf8");

      const copied = [...dockerfile.matchAll(/^COPY\s+(\S+)\.deb\s/gm)].map((match) => match[1]).sort();
      const pinned = template.runtimeLibraries.map((library) => library.name).sort();
      expect(copied).toEqual(pinned);
    });

    it("declares the ENTRYPOINT the builder's launch form depends on", async () => {
      const dockerfile = await readFile(join(TEMPLATE_ROOT, version, "Dockerfile"), "utf8");
      const declared = /^ENTRYPOINT\s+\[\s*"stellar"\s*\]\s*$/m.test(dockerfile);
      if (version === "v1" || version === "v2") {
        expect(declared).toBe(false);
        return;
      }
      expect(declared).toBe(true);
      expect(/^CMD\s+\[\s*\]\s*$/m.test(dockerfile)).toBe(true);
    });

    it("installs every pinned library from the local file, never from a package repository", async () => {
      const dockerfile = await readFile(join(TEMPLATE_ROOT, version, "Dockerfile"), "utf8");
      expect(dockerfile).not.toMatch(/apt-get\s+install|apt\s+install|dpkg\s+-i\s+\w+[^./]*$/m);

      const template = await loadCompositionTemplate(TEMPLATE_ROOT, version);
      for (const library of template.runtimeLibraries) {
        expect(dockerfile).toContain(`dpkg -i /tmp/${library.name}.deb`);
      }
    });
  });

  it("pins v2's libdbus-1-3 at the checksum Debian's signed index publishes", async () => {
    const template = await loadCompositionTemplate(TEMPLATE_ROOT, "v2");
    expect(template.runtimeLibraries).toEqual([
      {
        name: "libdbus-1-3",
        version: "1.14.10-1~deb12u1",
        url: "https://snapshot.debian.org/archive/debian/20230924T084440Z/pool/main/d/dbus/libdbus-1-3_1.14.10-1~deb12u1_arm64.deb",
        sha256: "2a423794f44ee756f70fda67c6e47b15afe3dd22cd69e51f5d14d2ec9538f806",
      },
    ]);
  });

  it("changes only the base image and libdbus-1-3 between v3-amd64 and v4-amd64", async () => {
    const [v3, v4] = await Promise.all([
      loadCompositionTemplate(TEMPLATE_ROOT, "v3-amd64"),
      loadCompositionTemplate(TEMPLATE_ROOT, "v4-amd64"),
    ]);
    expect(v4.runtimeLibraries).toEqual([
      {
        name: "libdbus-1-3",
        version: "1.16.6-0+deb13u1",
        url: "https://snapshot.debian.org/archive/debian-security/20261208T175404Z/pool/updates/main/d/dbus/libdbus-1-3_1.16.6-0+deb13u1_amd64.deb",
        sha256: "d31c57efd9f75dbc86732f016ef7fb244edd9d0908186aaeddc7b6fb9109ff99",
      },
    ]);
    expect(v4.baseImage.digest).not.toBe(v3.baseImage.digest);
    expect({
      ...v4,
      templateVersion: v3.templateVersion,
      baseImage: v3.baseImage,
      runtimeLibraries: v3.runtimeLibraries,
    }).toEqual(v3);
  });

  it("keeps v2's non-library pins byte-identical to v1's", async () => {
    const [v1, v2] = await Promise.all([
      loadCompositionTemplate(TEMPLATE_ROOT, "v1"),
      loadCompositionTemplate(TEMPLATE_ROOT, "v2"),
    ]);
    expect({ ...v2, templateVersion: "v1", runtimeLibraries: [] }).toEqual(v1);
  });
});
