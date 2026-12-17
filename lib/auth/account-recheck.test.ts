import { describe, expect, it } from "vitest";
import { ACCOUNT_RECHECK_MS, needsAccountRecheck } from "./account-recheck";

const now = 1_800_000_000_000;

describe("needsAccountRecheck", () => {
  it("always re-reads at sign-in and on an explicit update", () => {
    expect(needsAccountRecheck({ isSignIn: true, checkedAt: now, now })).toBe(true);
    expect(needsAccountRecheck({ isSignIn: false, trigger: "update", checkedAt: now, now })).toBe(true);
  });

  it("re-reads a token that has never been checked (issued before this change)", () => {
    expect(needsAccountRecheck({ isSignIn: false, checkedAt: undefined, now })).toBe(true);
    expect(needsAccountRecheck({ isSignIn: false, checkedAt: "123", now })).toBe(true);
    expect(needsAccountRecheck({ isSignIn: false, checkedAt: Number.NaN, now })).toBe(true);
  });

  it("skips the database within the window", () => {
    expect(needsAccountRecheck({ isSignIn: false, checkedAt: now, now })).toBe(false);
    expect(needsAccountRecheck({ isSignIn: false, checkedAt: now - ACCOUNT_RECHECK_MS + 1, now })).toBe(false);
  });

  it("re-reads once the window has passed", () => {
    expect(needsAccountRecheck({ isSignIn: false, checkedAt: now - ACCOUNT_RECHECK_MS, now })).toBe(true);
    expect(needsAccountRecheck({ isSignIn: false, checkedAt: now - 10 * ACCOUNT_RECHECK_MS, now })).toBe(true);
  });

  it("treats a check time in the future as stale", () => {
    expect(needsAccountRecheck({ isSignIn: false, checkedAt: now + 1000, now })).toBe(true);
  });
});

describe("session refresh callers", () => {
  it("never call useSession().update() with no argument", async () => {
    const { readFileSync, readdirSync, statSync } = await import("node:fs");
    const { join } = await import("node:path");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === "generated" || name === "node_modules") continue;
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(name)) files.push(p);
      }
    };
    walk("app");
    walk("components");
    const offenders = files.filter((f) => {
      // Ignore comments, which mention update() when explaining this rule.
      const src = readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
      return /\{[^}]*\bupdate\b[^}]*\}\s*=\s*useSession\(/.test(src) && /\bupdate\(\s*\)/.test(src);
    });
    expect(offenders).toEqual([]);
  });
});
