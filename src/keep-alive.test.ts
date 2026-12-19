import { describe, expect, test } from "bun:test";
import { Glob } from "bun";

/**
 * GitHub disables a public repository's scheduled workflows after 60 days without activity, so every
 * scheduled workflow here, and every scheduled README example, re-enables itself on each run (plan
 * decision A31; that this restarts the 60 days is likely, not documented or proven). The job stands alone: it
 * holds `actions: write` and nothing else, and it waits for no other job, so a failed check cannot stop
 * it. It names only its own file and skips a workflow a person disabled, so it does not undo that.
 */

const root = new URL("../", import.meta.url).pathname;

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? { ...value } : {};
}

function isScheduled(doc: unknown): boolean {
  return record(record(doc)["on"])["schedule"] !== undefined;
}

/** What is wrong with a workflow's keep-alive job; empty when it is right. */
function problems(doc: unknown, file: string): string[] {
  const job = record(record(record(doc)["jobs"])["keep-alive"]);
  const steps = Array.isArray(job["steps"]) ? job["steps"].map(record) : [];
  const workflow = `repos/$GITHUB_REPOSITORY/actions/workflows/${file}`;
  const run = `state="$(gh api "${workflow}" --jq .state)"\nif [ "$state" != disabled_manually ]; then gh api --silent -X PUT "${workflow}/enable"; fi\n`;
  const found: string[] = [];
  if (steps.length !== 1 || steps[0]?.["run"] !== run) found.push(`its one step must be: ${run}`);
  if (record(steps[0]?.["env"])["GH_TOKEN"] !== "${{ github.token }}") found.push("the step needs GH_TOKEN");
  if (!Bun.deepEquals(job["permissions"], { actions: "write" })) found.push("it must hold actions: write only");
  if (job["timeout-minutes"] !== 5) found.push("it must stop after 5 minutes");
  if (job["needs"] !== undefined) found.push("it must wait for no other job");
  return found;
}

describe("scheduled workflows keep themselves enabled", () => {
  test("every scheduled workflow of this repository", async () => {
    const scheduled: string[] = [];
    for await (const path of new Glob(".github/workflows/*.{yml,yaml}").scan({ cwd: root, dot: true })) {
      const doc: unknown = Bun.YAML.parse(await Bun.file(root + path).text());
      if (!isScheduled(doc)) continue;
      scheduled.push(path);
      expect({ path, problems: problems(doc, path.split("/").at(-1) ?? "") }).toEqual({ path, problems: [] });
    }
    expect(scheduled).toContain(".github/workflows/cloudflare-token.yml");
  });

  test("every scheduled README example, whose first line names its file", async () => {
    const readme = await Bun.file(`${root}README.md`).text();
    const blocks = [...readme.matchAll(/```yaml\n([\s\S]*?)```/g)].map((m) => m[1] ?? "");
    const scheduled = blocks.filter((block) => isScheduled(Bun.YAML.parse(block)));
    expect(scheduled.length).toBeGreaterThan(0);
    for (const block of scheduled) {
      const file = /^# \.github\/workflows\/(\S+)/.exec(block)?.[1] ?? "";
      expect({ file, problems: problems(Bun.YAML.parse(block), file) }).toEqual({ file, problems: [] });
    }
  });
});
