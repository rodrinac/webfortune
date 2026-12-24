import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const hookSource = join(repoRoot, ".githooks", "pre-push");

function git(cwd, args) {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_SYSTEM: "/dev/null",
    },
  });
  assert.equal(
    result.status,
    0,
    `git ${args.join(" ")} failed: ${result.stderr || result.stdout}`,
  );
  return result.stdout.trim();
}

function createFixture({
  branch = "main",
  reactDoctorExitCode = 0,
  installReactDoctor = true,
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), "webfortune-pre-push-"));
  const repoDir = join(dir, "repo");
  const binDir = join(dir, "bin");
  const logFile = join(dir, "calls.log");

  mkdirSync(join(repoDir, ".githooks"), { recursive: true });
  mkdirSync(binDir, { recursive: true });
  copyFileSync(hookSource, join(repoDir, ".githooks", "pre-push"));
  chmodSync(join(repoDir, ".githooks", "pre-push"), 0o755);

  const writeStub = (stubDir, name, exitCode = 0) => {
    const stubPath = join(stubDir, name);
    writeFileSync(
      stubPath,
      `#!/usr/bin/env bash\nprintf '%s' "${name}" >> "$CALL_LOG"\nfor arg in "$@"; do printf ' %s' "$arg" >> "$CALL_LOG"; done\nprintf '\\n' >> "$CALL_LOG"\nexit ${exitCode}\n`,
    );
    chmodSync(stubPath, 0o755);
  };

  writeStub(binDir, "npm", 0);
  // Fail loudly if the hook ever attempts to invoke npx instead of the local binary.
  writeStub(binDir, "npx", 99);

  if (installReactDoctor) {
    const localBinDir = join(repoDir, "node_modules", ".bin");
    mkdirSync(localBinDir, { recursive: true });
    writeStub(localBinDir, "react-doctor", reactDoctorExitCode);
  }

  git(repoDir, ["init", "-b", branch]);
  git(repoDir, ["config", "user.name", "Test User"]);
  git(repoDir, ["config", "user.email", "test@example.com"]);
  writeFileSync(join(repoDir, "README.md"), "hello\n");
  git(repoDir, ["add", "README.md", ".githooks/pre-push"]);
  git(repoDir, ["commit", "-m", "chore: init"]);

  return {
    repoDir,
    runHook() {
      writeFileSync(logFile, "");
      const result = spawnSync("/bin/bash", [join(repoDir, ".githooks", "pre-push")], {
        cwd: repoDir,
        encoding: "utf8",
        env: {
          PATH: `${binDir}:/usr/bin:/bin`,
          CALL_LOG: logFile,
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_CONFIG_SYSTEM: "/dev/null",
        },
      });
      const calls = readFileSync(logFile, "utf8")
        .split("\n")
        .filter(Boolean);
      return { ...result, calls };
    },
    cleanup() {
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("runs diff-scoped react-doctor blocking on errors when web files change", () => {
  const fixture = createFixture();
  try {
    mkdirSync(join(fixture.repoDir, "web"), { recursive: true });
    writeFileSync(join(fixture.repoDir, "web", "App.tsx"), "export const App = () => null;\n");

    const result = fixture.runHook();
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.deepEqual(result.calls, [
      "npm test",
      "react-doctor . --blocking error --no-telemetry --no-supply-chain --verbose --yes --scope changed --base main --include-untracked",
    ]);
  } finally {
    fixture.cleanup();
  }
});

test("blocks push when react-doctor exits non-zero", () => {
  const fixture = createFixture({ reactDoctorExitCode: 1 });
  try {
    mkdirSync(join(fixture.repoDir, "web"), { recursive: true });
    writeFileSync(join(fixture.repoDir, "web", "App.tsx"), "export const App = () => null;\n");

    const result = fixture.runHook();
    assert.equal(result.status, 1);
    assert.equal(result.calls.length, 2);
    assert.match(result.calls[1], /^react-doctor /);
  } finally {
    fixture.cleanup();
  }
});

test("fails closed with npm ci guidance when local react-doctor binary is missing", () => {
  const fixture = createFixture({ installReactDoctor: false });
  try {
    mkdirSync(join(fixture.repoDir, "web"), { recursive: true });
    writeFileSync(join(fixture.repoDir, "web", "App.tsx"), "export const App = () => null;\n");

    const result = fixture.runHook();
    assert.equal(result.status, 1);
    assert.deepEqual(result.calls, ["npm test"]);
    assert.match(result.stderr, /react-doctor/);
    assert.match(result.stderr, /npm ci/);
  } finally {
    fixture.cleanup();
  }
});

test("pins react-doctor exactly in package.json and locks its integrity in package-lock.json", () => {
  const pkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
  const spec = pkg.devDependencies?.["react-doctor"];
  assert.equal(typeof spec, "string", "react-doctor must be in devDependencies");
  assert.match(
    spec,
    /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/,
    `expected exact react-doctor version pin, got ${spec}`,
  );

  const lock = JSON.parse(readFileSync(join(repoRoot, "package-lock.json"), "utf8"));
  const entry = lock.packages?.["node_modules/react-doctor"];
  assert.ok(entry, "node_modules/react-doctor must be locked in package-lock.json");
  assert.equal(entry.version, spec);
  assert.match(entry.integrity || "", /^sha512-/);
});

test("skips react-doctor when only tests change", () => {
  const fixture = createFixture();
  try {
    mkdirSync(join(fixture.repoDir, "tests"), { recursive: true });
    writeFileSync(join(fixture.repoDir, "tests", "sample.test.mjs"), "// test\n");

    const result = fixture.runHook();
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.deepEqual(result.calls, ["npm test"]);
  } finally {
    fixture.cleanup();
  }
});

test("falls back to full scope when no base branch exists", () => {
  const fixture = createFixture({ branch: "feature-only" });
  try {
    mkdirSync(join(fixture.repoDir, "web"), { recursive: true });
    writeFileSync(join(fixture.repoDir, "web", "App.tsx"), "export const App = () => null;\n");

    const result = fixture.runHook();
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.deepEqual(result.calls, [
      "npm test",
      "react-doctor . --blocking error --no-telemetry --no-supply-chain --verbose --yes --scope full",
    ]);
  } finally {
    fixture.cleanup();
  }
});

test("skips all checks when only docs change", () => {
  const fixture = createFixture();
  try {
    writeFileSync(join(fixture.repoDir, "README.md"), "updated\n");

    const result = fixture.runHook();
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.deepEqual(result.calls, []);
    assert.match(result.stdout, /skipping local checks/);
  } finally {
    fixture.cleanup();
  }
});
