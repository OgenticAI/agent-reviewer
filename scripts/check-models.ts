#!/usr/bin/env node
/**
 * Weekly check that the reviewer's models are served and current.
 *
 * Reads the configured models the same way the reviewer does (src/models.ts,
 * honouring REVIEWER_MODEL / REVIEWER_ADJUDICATION_MODEL / REVIEWER_TRIAGE_MODEL),
 * lists models from the Anthropic Models API, and exits 1 on any finding so
 * the scheduled run goes red and emails whoever owns the workflow.
 *
 * Usage: ANTHROPIC_API_KEY=... tsx scripts/check-models.ts
 */

import { appendFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";

import { adjudicationModel, reviewModel, triageModel } from "../src/models.js";
import { assessModels, formatFindings, type ListedModel } from "../src/release/model-freshness.js";

async function main(): Promise<number> {
  if (!process.env["ANTHROPIC_API_KEY"]) {
    console.error("ANTHROPIC_API_KEY is not set.");
    return 4;
  }
  const anthropic = new Anthropic();
  const listed: ListedModel[] = [];
  for await (const m of anthropic.models.list({ limit: 100 })) {
    listed.push({ id: m.id, created_at: m.created_at });
  }

  const findings = assessModels(listed, [
    { role: "review", model: reviewModel() },
    { role: "adjudication", model: adjudicationModel() },
    { role: "triage", model: triageModel() },
  ]);
  const report = formatFindings(findings);
  console.log(report);

  const summary = process.env["GITHUB_STEP_SUMMARY"];
  if (summary) appendFileSync(summary, `## Reviewer model check\n\n${report.replace(/\n/g, "\n\n")}\n`);

  return findings.length === 0 ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error);
    process.exit(1);
  },
);
