#!/usr/bin/env python3
"""qn bench: how reliably does qn finish real tasks? pass^k, as in tau-bench (Yao, Shinn et al., 2024).

Each task runs k times in a fresh folder. A run passes when the agent finishes within the time limit and the task's hidden check passes
afterwards; the agent never sees the check. pass^k is the share of tasks that passed in all k runs: an agent
that succeeds once in three tries is not one you can leave alone.

  python3 bench/run.py [-k 3] [--timeout 1800] [-m MODEL] [--keep failed|all|none] [--qn=--fast] bench/tasks/*.json

A failed run is kept in ~/.local/state/qn/bench/ (--keep-dir): its folder as the agent left it (work/),
what the agent did (transcript.jsonl), where the time went (steps.log) and the check's output (check.txt).

A task file:
  {"name": "...",
   "fixture": "optional folder (next to the task file) copied into the run folder first",
   "setup": "shell script run in the folder (create files, git init, or git worktree add ...)",
   "prompt": "what qn is asked to do",
   "check": "shell script run in the folder afterwards; exit 0 = pass"}
Keep private tasks (replays of your own repositories) in ~/.config/qn/bench/, not in this repository.
"""
import argparse, json, os, queue, shutil, subprocess, sys, tempfile, threading, time

QN = os.environ.get("QN_BENCH_QN") or shutil.which("qn") or os.path.expanduser("~/.local/bin/qn")
NOISY = ("message_update", "tool_execution_update")  # one event per token: left out of the transcript


def brief(args):
    text = args if isinstance(args, str) else json.dumps(args, ensure_ascii=False)
    return " ".join(text.split())[:120]


def sh(script, cwd, timeout=900):
    r = subprocess.run(["zsh", "-c", script], cwd=cwd, capture_output=True, text=True, timeout=timeout)
    return r.returncode, (r.stdout + r.stderr)[-2000:]


def agent(prompt, cwd, timeout, model, log, flags=()):
    cmd = [QN, "-y"] + (["-m", model] if model else []) + list(flags) + ["--mode", "rpc", "--no-session"]
    p = subprocess.Popen(cmd, cwd=cwd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, bufsize=1)
    q = queue.Queue()
    threading.Thread(target=lambda: [q.put(l) for l in p.stdout], daemon=True).start()
    p.stdin.write(json.dumps({"type": "prompt", "message": prompt}) + "\n"); p.stdin.flush()
    t, tools, done = time.time(), 0, False
    events, steps = open(os.path.join(log, "transcript.jsonl"), "w"), open(os.path.join(log, "steps.log"), "w")
    idle, running, last = t, {}, "none"  # when the model last got the turn; tool calls in flight; last event seen

    def step(what, took, note=""):
        steps.write(f"{time.time() - t:8.1f}s  {what:16.16s} {took:7.1f}s  {note}\n"); steps.flush()

    while time.time() - t < timeout and not done:
        try: line = q.get(timeout=1)
        except queue.Empty: continue
        try: e = json.loads(line.split("\x1b[K")[-1])
        except ValueError: continue
        if not isinstance(e, dict): continue
        kind, now = e.get("type"), time.time()
        if kind not in NOISY:
            events.write(json.dumps({"t": round(now - t, 1), **e}, ensure_ascii=False) + "\n"); events.flush()
            last = kind
        if kind == "tool_execution_start":
            tools += 1
            if not running: step("model", now - idle)
            running[e.get("toolCallId")] = (now, e.get("toolName", "?"), brief(e.get("args", "")))
        elif kind == "tool_execution_end":
            began, name, args = running.pop(e.get("toolCallId"), (now, e.get("toolName", "?"), ""))
            step(name, now - began, ("error  " if e.get("isError") else "ok     ") + args)
            if not running: idle = now
        done = kind == "agent_end"
    now = time.time()
    for began, name, args in running.values(): step(name, now - began, "running " + args)
    if not running: step("model", now - idle, "" if done else "no tool call yet")
    steps.write(f"{'finished' if done else 'timed out'} after {now - t:.1f}s, {tools} tool calls, last event: {last}\n")
    events.close(); steps.close()
    p.stdin.close(); p.terminate()
    try: p.wait(20)
    except subprocess.TimeoutExpired: p.kill()
    return done, tools, time.time() - t


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("tasks", nargs="+"); ap.add_argument("-k", type=int, default=3)
    ap.add_argument("--timeout", type=int, default=1800); ap.add_argument("-m", "--model")
    ap.add_argument("--keep", choices=["failed", "all", "none"], default="failed", help="which runs to keep on disk (default: failed)")
    ap.add_argument("--qn", default="", help='extra qn flags for every run; write it with "=", e.g. --qn=--fast or --qn="--think 512"')
    ap.add_argument("--keep-dir", default=os.path.expanduser("~/.local/state/qn/bench"))
    a = ap.parse_args()
    table = []
    for path in a.tasks:
        task = json.load(open(path)); runs = []
        for i in range(a.k):
            work, log = tempfile.mkdtemp(prefix="qn-bench-"), tempfile.mkdtemp(prefix="qn-bench-log-")
            if task.get("fixture"):
                shutil.copytree(os.path.join(os.path.dirname(os.path.abspath(path)), task["fixture"]), work, dirs_exist_ok=True)
            code, out = sh(task.get("setup", "true"), work)
            if code:
                print(f"{task['name']}: setup failed\n{out}"); shutil.rmtree(work, ignore_errors=True); shutil.rmtree(log, ignore_errors=True); break
            finished, tools, secs = agent(task["prompt"], work, a.timeout, a.model, log, a.qn.split())
            code, out = sh(task["check"], work)
            ok = finished and code == 0  # out of time is a failure even when the files are already right
            runs.append(ok)
            print(f"{task['name']} run {i + 1}/{a.k}: {'PASS' if ok else 'FAIL'}{'' if finished else ' (timed out)'} in {secs / 60:.1f} min, {tools} tool calls", flush=True)
            sh(task.get("cleanup", "true"), work)
            if a.keep == "all" or (a.keep == "failed" and not ok):
                kept = os.path.join(a.keep_dir, f"{task['name']}-run{i + 1}-{time.strftime('%Y%m%d-%H%M%S')}")
                os.makedirs(a.keep_dir, exist_ok=True); shutil.move(log, kept); shutil.move(work, os.path.join(kept, "work"))
                with open(os.path.join(kept, "check.txt"), "w") as f: f.write(f"exit {code}\n{out}")
                print(f"  kept in {kept}", flush=True)
            shutil.rmtree(work, ignore_errors=True); shutil.rmtree(log, ignore_errors=True)
        table.append((task["name"], runs))
    k = a.k
    print(f"\n{'task':32s} passes   pass^{k}")
    for name, runs in table: print(f"{name[:32]:32s} {sum(runs)}/{len(runs):<6} {'yes' if runs and all(runs) and len(runs) == k else 'no'}")
    n = len(table) or 1
    print(f"\npass^1 {sum(sum(r) for _, r in table) / max(1, sum(len(r) for _, r in table)):.0%}   pass^{k} {sum(1 for _, r in table if r and all(r) and len(r) == k) / n:.0%}")


if __name__ == "__main__":
    sys.exit(main())
