import { expect, it } from "vitest";
import { fakeGithub } from "../../adapters/src/github";
import { ENGINE_REPO, RUN_WORKFLOW, startRun } from "./dispatch";

it("starts a Job by dispatching run.yml in the engine repo", async () => {
  const github = fakeGithub();
  await startRun(github, { jobs: "documents", subject: "ABC" });
  expect(github.dispatched).toEqual([
    {
      repo: ENGINE_REPO,
      workflow: RUN_WORKFLOW,
      ref: "main",
      inputs: { jobs: "documents", subject: "ABC" },
    },
  ]);
});

it("sends no subject for a Job that has none", async () => {
  const github = fakeGithub();
  await startRun(github, { jobs: "forecast" });
  expect(github.dispatched[0]?.inputs).toEqual({ jobs: "forecast" });
});

it("lets a refused dispatch reach the caller", async () => {
  await expect(
    startRun(fakeGithub({ failDispatch: () => true }), { jobs: "forecast" }),
  ).rejects.toThrow();
});
