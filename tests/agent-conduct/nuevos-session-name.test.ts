import { test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nameNuevosConversation } from "../../skills/agent-conduct/scripts/lib/session-name";

const context = { NV_RUN: "run_mock", NV_CONVERSATION: "c_mock" };
const initial = { id: "c_mock", run_id: "run_mock", status: "running", created_at: "2026-12-23T23:30:00Z", title: "original" };
const expected = "1224｜RES｜示例";

function fixture(options: { record?: Partial<typeof initial>; rejectRead?: boolean; rejectWrite?: boolean; commitThenReject?: boolean; ignoreWrite?: boolean; badReadback?: boolean } = {}) {
  let record = { ...initial, ...options.record };
  const calls: string[][] = [];
  const nv = async (...args: string[]) => {
    calls.push(args);
    if (args[0] === "conversations" && args[1] === "show") {
      expect(args).toEqual(["conversations", "show", "c_mock", "--json"]);
      if (options.rejectRead || (options.badReadback && calls.length > 1)) throw new Error("read unavailable");
      return JSON.stringify(record);
    }
    expect(args).toEqual(["conversations", "rename", "c_mock", "--title", expected, "--json"]);
    if (!options.rejectWrite && !options.ignoreWrite) record.title = expected;
    if (options.rejectWrite || options.commitThenReject) throw new Error("write response unavailable");
    return JSON.stringify(record);
  };
  return { nv, calls };
}

test("no private credential variable needed; use documented commands and read back", async () => {
  const f = fixture();
  expect(await nameNuevosConversation(f.nv, context, "RES", "示例", false)).toMatchObject({status: "named", label: expected, previousTitle: "original"});
  expect(f.calls.map(c => c[1])).toEqual(["show","rename","show"]);
});
test("no Nuevos context is not a Nuevos host; partial context must never write", async () => {
  const f = fixture();
  expect(await nameNuevosConversation(f.nv, {}, "RES", "示例", false)).toBeNull();
  for (const env of [ { NV_RUN: "run_mock" }, { NV_CONVERSATION: "c_mock" } ]) {
    expect(await nameNuevosConversation(f.nv, env, "RES", "示例", false)).toMatchObject({status: "skipped", reason: "nuevos_context_incomplete"});
  }
  expect(f.calls).toEqual([]);
});
test("stale / different run or conversation is skipped", async () => {
  for (const record of [{ run_id: "run_other" }, { id: "c_other" }]) {
    const f = fixture({ record });
    expect(await nameNuevosConversation(f.nv, context, "RES", "示例", false)).toMatchObject({status: "skipped", reason: "nuevos_run_mismatch"});
    expect(f.calls.map(c => c[1])).toEqual(["show"]);
  }
});
test("completed run is skipped; no write", async () => {
  const f = fixture({ record: { status: "completed" } });
  expect(await nameNuevosConversation(f.nv, context, "RES", "示例", false)).toMatchObject({status: "skipped", reason: "nuevos_run_not_active"});
  expect(f.calls.map(c => c[1])).toEqual(["show"]);
});
test("dry run and unchanged title do not write", async () => {
  const a = fixture();
  expect(await nameNuevosConversation(a.nv, context, "RES", "示例", true)).toMatchObject({status: "dry-run", label: expected});
  expect(a.calls.map(c => c[1])).toEqual(["show"]);
  const b = fixture({record: {title: expected}});
  expect(await nameNuevosConversation(b.nv, context, "RES", "示例", false)).toMatchObject({status: "unchanged"});
  expect(b.calls.map(c => c[1])).toEqual(["show"]);
});
test("unavailable CLI skips, never attempts rename", async () => {
  const f = fixture({ rejectRead: true });
  expect(await nameNuevosConversation(f.nv, context, "RES", "示例", false)).toMatchObject({status: "skipped", reason: "nuevos_read_failed"});
  expect(f.calls.map(c => c[1])).toEqual(["show"]);
});
test("write rejection or unconfirmed write is not success; no replay", async () => {
  for (const options of [{rejectWrite:true},{ignoreWrite:true},{badReadback:true}]) {
    const f = fixture(options);
    expect(await nameNuevosConversation(f.nv, context, "RES", "示例", false)).toMatchObject({status: "failed"});
    expect(f.calls.map(c => c[1])).toEqual(["show","rename","show"]);
  }
});
test("lost ACK after commit is verified once, not replayed", async () => {
  const f = fixture({ commitThenReject: true });
  expect(await nameNuevosConversation(f.nv, context, "RES", "示例", false)).toMatchObject({status: "named", label: expected});
  expect(f.calls.map(c => c[1])).toEqual(["show","rename","show"]);
});

test("Nuevos CLI dispatch selects the adapter without private variables and does not fall through on partial context", () => {
  const root = mkdtempSync(join(tmpdir(), "nuevos-session-name-cli-"));
  try {
    const bin = join(root, "bin");
    const state = join(root, "state.json");
    mkdirSync(bin);
    writeFileSync(state, JSON.stringify({ calls: [], record: initial }));
    const nv = join(bin, "nv");
    writeFileSync(nv, `#!/usr/bin/env bun
import { readFileSync, writeFileSync } from "node:fs";
const s = JSON.parse(readFileSync(${JSON.stringify(state)}, "utf8"));
const a = process.argv.slice(2); s.calls.push(a);
if (a[0] !== "conversations" || a[2] !== "c_mock") process.exit(2);
if (a[1] === "rename" && a[3] === "--title") s.record.title = a[4];
console.log(JSON.stringify(s.record));
writeFileSync(${JSON.stringify(state)}, JSON.stringify(s));
`);
    chmodSync(nv, 0o755);
    const script = new URL("../../skills/agent-conduct/scripts/name-session.ts", import.meta.url).pathname;
    const run = (env: Record<string,string>) => Bun.spawnSync(["bun", script, "--type", "RES", "--topic", "示例"], {
      env: { PATH: `${bin}:${process.env.PATH}`, HOME: root, NV_BIN: nv, ...env }, stdout: "pipe", stderr: "pipe",
    });
    const result = run(context);
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout.toString())).toMatchObject({ ok: true, named: true, label: expected });
    const saved = JSON.parse(readFileSync(state, "utf8"));
    expect(saved.calls.map((a: string[]) => a[1])).toEqual(["show", "rename", "show"]);
    expect(saved.record.title).toBe(expected);
    const partial = run({ NV_RUN: context.NV_RUN, CODEX_THREAD_ID: "inherited-thread" });
    expect(partial.exitCode).toBe(0);
    expect(JSON.parse(partial.stdout.toString())).toMatchObject({ named: false, targets: [{ target: "nuevos-conversation", reason: "nuevos_context_incomplete" }] });
    expect(JSON.parse(readFileSync(state, "utf8")).calls).toEqual(saved.calls);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
