import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  parseEcosystemLatestRelease,
  attachLatestReleases,
  resolveProjectLatestRelease,
} from "../../scripts/lib/project-releases.mjs";

describe("project-releases helpers", () => {
  it("parses ecosystem latest_release strings with and without dates", () => {
    const withDate = parseEcosystemLatestRelease({
      name: "attestia",
      url: "https://github.com/mcp-tool-shop-org/attestia",
      latest_release: "v2.1.6 (2026-12-09)",
      releases: 13,
    });
    assert.deepEqual(withDate, {
      repo: "attestia",
      tag: "v2.1.6",
      name: "v2.1.6",
      publishedAt: "2026-12-09T00:00:00Z",
      url: "https://github.com/mcp-tool-shop-org/attestia/releases/tag/v2.1.6",
      prerelease: false,
    });

    const tagOnly = parseEcosystemLatestRelease({
      name: "demo",
      latest_release: "v1.0.0-rc.1",
    });
    assert.equal(tagOnly.tag, "v1.0.0-rc.1");
    assert.equal(tagOnly.prerelease, true);
    assert.equal(tagOnly.publishedAt, "");
  });

  it("attaches newest release per repo case-insensitively and preserves prior release when not refetched", () => {
    const projects = [
      { repo: "attestia" },
      { repo: "older-tool" },
      { repo: "unreleased-tool" },
    ];
    const allReleases = [
      {
        repo: "Attestia",
        tag: "v2.1.5",
        name: "@mcptoolshop/attestia v2.1.5",
        publishedAt: "2026-12-06T07:48:04Z",
        url: "https://github.com/mcp-tool-shop-org/Attestia/releases/tag/v2.1.5",
        prerelease: false,
      },
      {
        repo: "Attestia",
        tag: "v2.1.6",
        name: "@mcptoolshop/attestia v2.1.6",
        publishedAt: "2026-12-09T01:42:08Z",
        url: "https://github.com/mcp-tool-shop-org/Attestia/releases/tag/v2.1.6",
        prerelease: false,
      },
    ];
    const previousProjects = [
      {
        repo: "older-tool",
        latestRelease: {
          tag: "v1.2.0",
          name: "v1.2.0",
          publishedAt: "2026-06-01T00:00:00Z",
          url: "https://github.com/mcp-tool-shop-org/older-tool/releases/tag/v1.2.0",
          prerelease: false,
        },
      },
    ];

    const { attached } = attachLatestReleases(projects, allReleases, previousProjects);
    assert.equal(attached, 2);
    assert.equal(projects[0].latestRelease.tag, "v2.1.6");
    assert.equal(projects[1].latestRelease.tag, "v1.2.0");
    assert.equal(projects[2].latestRelease, undefined);
  });

  it("resolves latestRelease even when a repo is absent from the capped releases.json feed", () => {
    const project = {
      repo: "attestia",
      latestRelease: {
        tag: "v2.1.6",
        name: "@mcptoolshop/attestia v2.1.6",
        publishedAt: "2026-12-09T01:42:08Z",
        url: "https://github.com/mcp-tool-shop-org/attestia/releases/tag/v2.1.6",
        prerelease: false,
      },
    };
    const cappedFeed = [
      { repo: "other-tool", tag: "v1.0.0", publishedAt: "2026-12-10T00:00:00Z", url: "https://example.com" },
    ];
    const resolved = resolveProjectLatestRelease(project, cappedFeed, null);
    assert.equal(resolved.tag, "v2.1.6");
  });

  it("falls back to ecosystem.json when neither project.latestRelease nor releases.json has the repo", () => {
    const project = { repo: "attestia" };
    const eco = {
      repos: [
        {
          name: "attestia",
          url: "https://github.com/mcp-tool-shop-org/attestia",
          releases: 10,
          latest_release: "v2.1.3 (2026-10-25)",
        },
      ],
    };
    const resolved = resolveProjectLatestRelease(project, [], eco);
    assert.equal(resolved.tag, "v2.1.3");
  });
});
