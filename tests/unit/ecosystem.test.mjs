import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { applyEcosystem, docsSite, isVerifiedInstall, siteLane, PATH_QUESTIONS } from "../../scripts/lib/ecosystem.mjs";

describe("siteLane", () => {
  it("maps catalog lanes onto the site filter vocabulary", () => {
    assert.equal(siteLane("shipped"), "shipped");
    assert.equal(siteLane("in-development"), "active_lab");
    assert.equal(siteLane("archive"), "seed_vault");
  });
});

describe("PATH_QUESTIONS", () => {
  it("covers every catalog path id", () => {
    assert.deepEqual(Object.keys(PATH_QUESTIONS).sort(), [
      "a-mcp-servers",
      "b-ai-agents",
      "c-game-tooling",
      "d-verification",
      "e-local-ai",
    ]);
  });
});

describe("applyEcosystem", () => {
  const ecosystem = {
    repos: [
      {
        name: "tool-compass",
        area: "mcp-servers",
        lane: "shipped",
        install: "npx @mcptoolshop/tool-compass",
        package: { npm: "@mcptoolshop/tool-compass" },
      },
      {
        name: "motif",
        area: "games-and-game-tooling",
        lane: "in-development",
        install: null,
        package: null,
      },
    ],
  };

  it("sets a verified install and area", () => {
    const projects = [{ repo: "tool-compass" }];
    const report = applyEcosystem(projects, ecosystem);
    assert.equal(report.applied, 1);
    assert.equal(projects[0].install, "npx @mcptoolshop/tool-compass");
    assert.equal(projects[0].area, "mcp-servers");
    assert.equal(projects[0].lane, "shipped");
    assert.equal(projects[0].catalogued, true);
  });

  it("clears a guessed install for a package we do not own", () => {
    const projects = [{ repo: "motif", install: "npm install motif" }];
    const report = applyEcosystem(projects, ecosystem);
    assert.equal(report.installsCleared, 1);
    assert.equal(projects[0].install, undefined);
    assert.equal(projects[0].lane, "active_lab");
  });

  it("leaves unknown repos alone", () => {
    const projects = [{ repo: "not-in-catalog", install: "npx whatever" }];
    applyEcosystem(projects, ecosystem);
    assert.equal(projects[0].install, "npx whatever");
    assert.equal(projects[0].catalogued, undefined);
  });

  it("preserves a verified PyPI override on dual-published Python packages", () => {
    const dualEco = {
      repos: [
        {
          name: "backpropagate",
          area: "training-and-datasets",
          lane: "shipped",
          install: "npx @mcptoolshop/backpropagate",
          package: { npm: "@mcptoolshop/backpropagate", pypi: "backpropagate" },
        },
      ],
    };
    const projects = [{ repo: "backpropagate", install: "pip install backpropagate" }];
    applyEcosystem(projects, dualEco);
    assert.equal(projects[0].install, "pip install backpropagate");
    assert.equal(isVerifiedInstall("pip install backpropagate", dualEco.repos[0].package), true);
    assert.equal(isVerifiedInstall("pip install stranger-pkg", dualEco.repos[0].package), false);
  });

  it("replaces an unverified override with the catalog install even on dual-published packages", () => {
    const dualEco = {
      repos: [
        {
          name: "backpropagate",
          area: "training-and-datasets",
          lane: "shipped",
          install: "npx @mcptoolshop/backpropagate",
          package: { npm: "@mcptoolshop/backpropagate", pypi: "backpropagate" },
        },
      ],
    };
    const projects = [{ repo: "backpropagate", install: "pip install stranger-pkg" }];
    applyEcosystem(projects, dualEco);
    assert.equal(projects[0].install, "npx @mcptoolshop/backpropagate");
  });
});

describe("docsSite", () => {
  it("accepts a Pages site of either organization", () => {
    assert.equal(
      docsSite("https://mcp-tool-shop-org.github.io/merchant-league/"),
      "https://mcp-tool-shop-org.github.io/merchant-league/"
    );
    assert.equal(
      docsSite("https://dogfood-lab.github.io/testing-os/"),
      "https://dogfood-lab.github.io/testing-os/"
    );
  });

  it("rejects a homepage that is not a docs site", () => {
    assert.equal(docsSite("https://www.npmjs.com/package/@mcptoolshop/research-os"), null);
    assert.equal(docsSite("http://mcp-tool-shop-org.github.io/roll/"), null);
    assert.equal(docsSite("https://mcp-tool-shop-org.github.io.example.com/roll/"), null);
    assert.equal(docsSite("javascript:alert(1)"), null);
    assert.equal(docsSite("not a url"), null);
    assert.equal(docsSite(undefined), null);
    assert.equal(docsSite(null), null);
  });
});

describe("applyEcosystem docs link", () => {
  const ecosystem = {
    repos: [
      { name: "merchant-league", area: "games-and-game-tooling", lane: "in-development",
        docs: "https://mcp-tool-shop-org.github.io/merchant-league/" },
      { name: "research-os", area: "agent-infrastructure", lane: "shipped",
        docs: "https://www.npmjs.com/package/@mcptoolshop/research-os" },
      { name: "chips", area: "agent-infrastructure", lane: "in-development" },
    ],
  };

  it("carries the repository's docs site onto the project", () => {
    const projects = [{ repo: "merchant-league" }];
    applyEcosystem(projects, ecosystem);
    assert.equal(projects[0].docs, "https://mcp-tool-shop-org.github.io/merchant-league/");
  });

  it("sets no docs link for a registry homepage or a missing one", () => {
    const projects = [{ repo: "research-os" }, { repo: "chips" }];
    applyEcosystem(projects, ecosystem);
    assert.equal(projects[0].docs, undefined);
    assert.equal(projects[1].docs, undefined);
  });

  it("clears a docs link the catalog no longer carries", () => {
    const projects = [{ repo: "chips", docs: "https://mcp-tool-shop-org.github.io/chips/" }];
    applyEcosystem(projects, ecosystem);
    assert.equal(projects[0].docs, undefined);
  });
});
