import { describe, expect, test } from "bun:test";
import manifest from "../fixtures/manifest.json" with { type: "json" };

type Fixture = Readonly<{ path: string; text: string }>;

const FORGE_HOSTS = new Set(["github.com", "linear.app", "bitbucket.org"]);
const ANONYMOUS_OWNER = "acme";

const scanned = await Array.fromAsync(
  new Bun.Glob("fixtures/**/*").scan({ dot: true }),
);
const fixturePaths = scanned
  .filter((path) => path !== "fixtures/manifest.json")
  .toSorted();
const fixtures: readonly Fixture[] = await Promise.all(
  fixturePaths.map(async (path) => ({
    path,
    text: await Bun.file(path).text(),
  })),
);

const urlsIn = (text: string): string[] =>
  text.match(/https?:\/\/[^\s"'`)<>\\]+/gu) ?? [];

const isAnonymousForgeUrl = (href: string): boolean => {
  const url = new URL(href);
  return (
    FORGE_HOSTS.has(url.hostname) &&
    url.pathname.split("/")[1] === ANONYMOUS_OWNER
  );
};

describe("fixtures", () => {
  test("are all listed in the manifest with their provenance", () => {
    expect(Object.keys(manifest).toSorted()).toEqual(fixturePaths);
  });

  test("parse as JSON when they are JSON files", () => {
    for (const fixture of fixtures.filter(({ path }) =>
      path.endsWith(".json"),
    )) {
      expect(
        () => JSON.parse(fixture.text) as unknown,
        fixture.path,
      ).not.toThrow();
    }
  });

  test("contain no e-mail address", () => {
    for (const fixture of fixtures) {
      expect(
        fixture.text.match(/[\w.+-]+@[\w-]+\.[\w.-]+/gu),
        fixture.path,
      ).toBeNull();
    }
  });

  test("only link to anonymous owners on forge hosts", () => {
    const leaks = fixtures.flatMap((fixture: Fixture) =>
      urlsIn(fixture.text)
        .filter((href) => !isAnonymousForgeUrl(href))
        .map((href) => `${fixture.path}: ${href}`),
    );
    expect(leaks).toEqual([]);
  });
});
