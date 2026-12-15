/**
 * Which Claude models the reviewer calls, in one place.
 *
 * Until December 2026 the model name was typed into five call sites. When
 * claude-sonnet-4-5 was retired on 30 Nov 2026 every review across the org
 * started returning ERROR, and nothing in this repo noticed. Now:
 *
 *   - every call site reads its model from here;
 *   - each can be overridden per repo or per org through an environment
 *     variable (the Action maps its `review_model` / `adjudication_model` /
 *     `triage_model` inputs onto them);
 *   - `scripts/check-models.ts` runs weekly and fails when a newer Sonnet or
 *     Haiku exists, or when a configured model is no longer served.
 *
 * Deliberately pinned, not "latest". A new model can grade the same checklist
 * differently, so a verdict shift should follow a decision, not a release.
 */

/** The main per-item UAT verdict and the audit's investigator + verifier. */
export const DEFAULT_REVIEW_MODEL = "claude-sonnet-5-5";

/** The small adjudication and triage passes. */
export const DEFAULT_FAST_MODEL = "claude-haiku-5-5";

type Env = Record<string, string | undefined>;

function pick(value: string | undefined, fallback: string): string {
  const trimmed = value?.trim();
  return trimmed ? trimmed : fallback;
}

export function reviewModel(env: Env = process.env): string {
  return pick(env["REVIEWER_MODEL"], DEFAULT_REVIEW_MODEL);
}

export function adjudicationModel(env: Env = process.env): string {
  return pick(env["REVIEWER_ADJUDICATION_MODEL"], DEFAULT_FAST_MODEL);
}

export function triageModel(env: Env = process.env): string {
  return pick(env["REVIEWER_TRIAGE_MODEL"], DEFAULT_FAST_MODEL);
}

/**
 * Claude 3.x and 4.x models. These accept `temperature: 0`; the 5.x
 * generation rejects any non-default sampling value with a 400.
 */
const PRE_5_GENERATION = /^claude-(?:[34]-|(?:opus|sonnet|haiku)-[34](?:-|$))/;

/**
 * Sampling parameters for a model. Older models keep `temperature: 0` so a
 * repo that pins one still gets repeatable output; current models send none.
 */
export function samplingFor(model: string): { temperature?: number } {
  return PRE_5_GENERATION.test(model) ? { temperature: 0 } : {};
}

/**
 * Settings for the short, no-tools calls (adjudication, triage).
 *
 * Current models think by default, and thinking tokens count against
 * `max_tokens`. With a 512-token cap that can leave no room for the answer.
 * Haiku 5.x can switch thinking off (at its default effort); for any other
 * current model the cap is raised instead so the answer still fits.
 */
export function shortCallSettings(
  model: string,
  maxTokens: number,
): { max_tokens: number; temperature?: number; thinking?: { type: "disabled" } } {
  if (PRE_5_GENERATION.test(model)) return { max_tokens: maxTokens, temperature: 0 };
  if (/^claude-haiku-5/.test(model)) return { max_tokens: maxTokens, thinking: { type: "disabled" } };
  return { max_tokens: Math.max(maxTokens, 4096) };
}
