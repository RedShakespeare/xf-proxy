import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

test("install-service script has valid Bash syntax", () => {
  const result = spawnSync("bash", ["-n", "scripts/install-service.sh"], {
    cwd: process.cwd(),
    encoding: "utf8",
  });

  assert.equal(result.status, 0, result.stderr);
});

test("install-service dry run renders env and systemd unit", () => {
  const result = spawnSync(
    "bash",
    ["scripts/install-service.sh", "--yes", "--dry-run"],
    {
      cwd: process.cwd(),
      encoding: "utf8",
    },
  );

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /HOST=127\.0\.0\.1/);
  assert.match(result.stdout, /CODEX_ROUTE_PREFIX=\/codex/);
  assert.match(result.stdout, /EnvironmentFile=.*xf-proxy\.env/);
  assert.match(result.stdout, /ExecStart=.*node .*src\/server\.js/);
  assert.match(result.stdout, /Dry run complete/);
});
