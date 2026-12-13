/**
 * Is the reviewer still on a served, current model?
 *
 * Pure: takes the Models API listing and the configured model names, returns
 * findings. `scripts/check-models.ts` does the I/O and sets the exit code.
 *
 * Two failure kinds:
 *   - `missing`: the configured model is not in the listing. It was retired
 *     or the name is wrong, and every review is erroring right now.
 *   - `newer`: a newer model of the same family (Sonnet, Haiku) exists. Not
 *     broken, but the switch is a decision someone should make.
 */

export type ListedModel = { id: string; created_at: string };

export type Configured = { role: string; model: string };

export type Finding =
  | { kind: "missing"; role: string; model: string }
  | { kind: "newer"; role: string; model: string; newest: string };

function family(id: string): string | null {
  const m = /^claude-(opus|sonnet|haiku|fable|mythos)-/.exec(id);
  return m ? m[1]! : null;
}

export function assessModels(listed: ListedModel[], configured: Configured[]): Finding[] {
  const byId = new Map(listed.map((m) => [m.id, m]));
  const findings: Finding[] = [];

  for (const { role, model } of configured) {
    const current = byId.get(model);
    if (!current) {
      findings.push({ kind: "missing", role, model });
      continue;
    }
    const fam = family(model);
    if (!fam) continue;
    const newest = listed
      .filter((m) => family(m.id) === fam)
      .reduce((a, b) => (Date.parse(b.created_at) > Date.parse(a.created_at) ? b : a), current);
    if (newest.id !== model) {
      findings.push({ kind: "newer", role, model, newest: newest.id });
    }
  }
  return findings;
}

export function formatFindings(findings: Finding[]): string {
  if (findings.length === 0) return "Reviewer models are current.";
  return findings
    .map((f) =>
      f.kind === "missing"
        ? `MISSING: ${f.role} model ${f.model} is not served. Reviews using it are failing. Update DEFAULT_* in src/models.ts or the org variable.`
        : `NEWER: ${f.role} model ${f.model} has a newer release, ${f.newest}. Decide whether to switch (src/models.ts default, or the REVIEWER_MODEL org variable).`,
    )
    .join("\n");
}
