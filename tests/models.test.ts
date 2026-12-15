import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  DEFAULT_FAST_MODEL,
  DEFAULT_REVIEW_MODEL,
  adjudicationModel,
  reviewModel,
  samplingFor,
  shortCallSettings,
  triageModel,
} from "../src/models.js";
import { assessModels, formatFindings } from "../src/release/model-freshness.js";

describe("model selection", () => {
  it("defaults to the pinned models", () => {
    expect(reviewModel({})).toBe(DEFAULT_REVIEW_MODEL);
    expect(adjudicationModel({})).toBe(DEFAULT_FAST_MODEL);
    expect(triageModel({})).toBe(DEFAULT_FAST_MODEL);
  });

  it("treats an empty or blank override as unset (an unset org variable passes '')", () => {
    expect(reviewModel({ REVIEWER_MODEL: "" })).toBe(DEFAULT_REVIEW_MODEL);
    expect(reviewModel({ REVIEWER_MODEL: "  " })).toBe(DEFAULT_REVIEW_MODEL);
  });

  it("honours overrides", () => {
    expect(reviewModel({ REVIEWER_MODEL: "claude-opus-5-5" })).toBe("claude-opus-5-5");
    expect(adjudicationModel({ REVIEWER_ADJUDICATION_MODEL: "claude-haiku-4-5" })).toBe("claude-haiku-4-5");
    expect(triageModel({ REVIEWER_TRIAGE_MODEL: "claude-sonnet-5-5" })).toBe("claude-sonnet-5-5");
  });

  it("no source file hardcodes a retired model", () => {
    for (const f of ["src/cli.ts", "src/audit-model.ts", ".github/actions/review/action.yml"]) {
      expect(readFileSync(f, "utf8")).not.toMatch(/claude-sonnet-4-5|claude-haiku-4-5/);
    }
  });

  it("action.yml auto-patch fallback matches DEFAULT_REVIEW_MODEL", () => {
    const action = readFileSync(".github/actions/review/action.yml", "utf8");
    expect(action).toContain(`inputs.review_model || '${DEFAULT_REVIEW_MODEL}'`);
  });
});

describe("sampling and short-call settings", () => {
  it("sends temperature 0 only to pre-5 models", () => {
    expect(samplingFor("claude-haiku-4-5")).toEqual({ temperature: 0 });
    expect(samplingFor("claude-sonnet-4-6")).toEqual({ temperature: 0 });
    expect(samplingFor("claude-3-5-haiku-20241022")).toEqual({ temperature: 0 });
    expect(samplingFor("claude-sonnet-5-5")).toEqual({});
    expect(samplingFor("claude-haiku-5-5")).toEqual({});
    expect(samplingFor("claude-opus-5-5")).toEqual({});
  });

  it("turns thinking off on Haiku 5.x and raises the cap elsewhere", () => {
    expect(shortCallSettings("claude-haiku-5-5", 512)).toEqual({ max_tokens: 512, thinking: { type: "disabled" } });
    expect(shortCallSettings("claude-haiku-4-5", 512)).toEqual({ max_tokens: 512, temperature: 0 });
    expect(shortCallSettings("claude-sonnet-5-5", 512)).toEqual({ max_tokens: 4096 });
  });
});

describe("assessModels", () => {
  const listed = [
    { id: "claude-sonnet-5", created_at: "2026-06-01T00:00:00Z" },
    { id: "claude-sonnet-5-5", created_at: "2026-10-01T00:00:00Z" },
    { id: "claude-haiku-5-5", created_at: "2026-10-01T00:00:00Z" },
    { id: "claude-opus-5-5", created_at: "2026-11-01T00:00:00Z" },
  ];

  it("is quiet when every model is served and newest in its family", () => {
    const f = assessModels(listed, [
      { role: "review", model: "claude-sonnet-5-5" },
      { role: "triage", model: "claude-haiku-5-5" },
    ]);
    expect(f).toEqual([]);
    expect(formatFindings(f)).toBe("Reviewer models are current.");
  });

  it("flags a retired model as missing", () => {
    expect(assessModels(listed, [{ role: "review", model: "claude-sonnet-4-5" }])).toEqual([
      { kind: "missing", role: "review", model: "claude-sonnet-4-5" },
    ]);
  });

  it("flags a newer model in the same family, ignoring other families", () => {
    expect(assessModels(listed, [{ role: "review", model: "claude-sonnet-5" }])).toEqual([
      { kind: "newer", role: "review", model: "claude-sonnet-5", newest: "claude-sonnet-5-5" },
    ]);
  });
});
