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

/** Claude 3.x and 4.x models. */
const PRE_5_GENERATION = /^claude-(?:[34]-|(?:opus|sonnet|haiku)-[34](?:-|$))/;

/**
 * Whether a model accepts `temperature: 0`. The 5.x generation rejects any
 * non-default sampling value with a 400, and so do Opus 4.7 and 4.8.
 */
function acceptsSampling(model: string): boolean {
  return PRE_5_GENERATION.test(model) && !/^claude-opus-4-[78](?:-|$)/.test(model);
}

/**
 * Sampling parameters for a model. Older models keep `temperature: 0` so a
 * repo that pins one still gets repeatable output; current models send none.
 */
export function samplingFor(model: string): { temperature?: number } {
  return acceptsSampling(model) ? { temperature: 0 } : {};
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
  if (acceptsSampling(model)) return { max_tokens: maxTokens, temperature: 0 };
  if (/^claude-haiku-5/.test(model)) return { max_tokens: maxTokens, thinking: { type: "disabled" } };
  return { max_tokens: Math.max(maxTokens, 4096) };
}

/**
 * Extra request fields for the two multi-turn tool loops (review and audit).
 *
 * - `drop_block`. Both loops edit their history: after five tool rounds the
 *   loop shortens old tool results in place, and the audit's closing turn
 *   withholds the tools. On Claude 5.x a thinking block is bound to everything
 *   sent before it, so either edit invalidates the blocks after it. With the
 *   setting unset, the request may fail with a 400 or may hand the model stale
 *   reasoning. `drop_block` makes the API drop those blocks instead.
 * - `fallbacks: "default"`. When the model declines a request, the API retries
 *   it on the model Anthropic recommends for that refusal category. Haiku 5.5
 *   has no server-side fallback.
 *
 * `body` is typed `object` because SDK 0.71 predates both fields. Upgrading the
 * SDK is not the way out: newer versions send API version 2026-10-21, which
 * rejects the `temperature` that pinned 4.x models still get.
 */
export function loopRequest(model: string): {
  body: object;
  options: { headers: Record<string, string> };
} {
  const body: Record<string, unknown> = {};
  const betas: string[] = [];
  if (/^claude-[a-z]+-5(?:-|$)/.test(model)) {
    body["thinking"] = { type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } };
    betas.push("thinking-binding-controls-2026-08-01");
  }
  if (/^claude-(?:sonnet-5-5|opus-5(?:-5)?|fable-5-[12])$/.test(model)) {
    body["fallbacks"] = "default";
    betas.push("server-side-fallback-2026-07-01");
  }
  return { body, options: { headers: betas.length > 0 ? { "anthropic-beta": betas.join(",") } : {} } };
}

/**
 * Why a response was declined, or undefined when it was not.
 *
 * Claude 5.x safety classifiers can decline a request with HTTP 200 and
 * `stop_reason: "refusal"`. The content is then empty or a partial answer, and
 * must not be read as the model's reply. Branch on `stop_reason`: the category
 * in `stop_details` is informational and can be null.
 */
export function refusalReason(completion: {
  model: string;
  stop_reason: string | null;
  stop_details?: { category?: string | null } | null;
}): string | undefined {
  if (completion.stop_reason !== "refusal") return undefined;
  const category = completion.stop_details?.category;
  return `${completion.model} declined the request (stop_reason "refusal"${category ? `, category "${category}"` : ""})`;
}
