#!/usr/bin/env python3
"""qn bench: how reliably does qn finish real tasks? pass^k, as in tau-bench (Yao, Shinn et al., 2024).

Each task runs k times in a fresh folder. A run passes when the task's hidden check passes afterwards;
the agent never sees the check. pass^k is the share of tasks that passed in all k runs: an agent
that succeeds once in three tries is not one you can leave alone.

  python3 bench/run.py [-k 3] [--timeout 1800] [-m MODEL] bench/tasks/*.json

A task file:
  {"name": "...",
   "fixture": "optional folder (next to the task file) copied into the run folder first",
   "setup": "shell script run in the folder (create files, git init, or git worktree add ...)",
   "prompt": "what qn is asked to do",
   "check": "shell script run in the folder afterwards; exit 0 = pass"}
Keep private tasks (replays of your own repositories) in ~/.config/qn/bench/, not in this repository.
"""
import argparse, json, os, queue, shutil, subprocess, sys, tempfile, threading, time

QN = shutil.which("qn") or os.path.expanduser("~/.local/bin/qn")


def sh(script, cwd, timeout=900):
    r = subprocess.run(["zsh", "-c", script], cwd=cwd, capture_output=True, text=True, timeout=timeout)
    return r.returncode, (r.stdout + r.stderr)[-2000:]


def agent(prompt, cwd, timeout, model):
    cmd = [QN, "-y"] + (["-m", model] if model else []) + ["--mode", "rpc", "--no-session"]
    p = subprocess.Popen(cmd, cwd=cwd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, bufsize=1)
    q = queue.Queue()
    threading.Thread(target=lambda: [q.put(l) for l in p.stdout], daemon=True).start()
    p.stdin.write(json.dumps({"type": "prompt", "message": prompt}) + "\n"); p.stdin.flush()
    t, tools, done = time.time(), 0, False
    while time.time() - t < timeout and not done:
        try: line = q.get(timeout=1)
        except queue.Empty: continue
        try: e = json.loads(line.split("\x1b[K")[-1])
        except ValueError: continue
        tools += e.get("type") == "tool_execution_start"
        done = e.get("type") == "agent_end"
    p.stdin.close(); p.terminate()
    try: p.wait(20)
    except subprocess.TimeoutExpired: p.kill()
    return done, tools, time.time() - t


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("tasks", nargs="+"); ap.add_argument("-k", type=int, default=3)
    ap.add_argument("--timeout", type=int, default=1800); ap.add_argument("-m", "--model")
    a = ap.parse_args()
    table = []
    for path in a.tasks:
        task = json.load(open(path)); runs = []
        for i in range(a.k):
            work = tempfile.mkdtemp(prefix="qn-bench-")
            if task.get("fixture"):
                shutil.copytree(os.path.join(os.path.dirname(os.path.abspath(path)), task["fixture"]), work, dirs_exist_ok=True)
            code, out = sh(task.get("setup", "true"), work)
            if code: print(f"{task['name']}: setup failed\n{out}"); break
            finished, tools, secs = agent(task["prompt"], work, a.timeout, a.model)
            ok = sh(task["check"], work)[0] == 0
            runs.append(ok)
            print(f"{task['name']} run {i + 1}/{a.k}: {'PASS' if ok else 'FAIL'}{'' if finished else ' (timed out)'} in {secs / 60:.1f} min, {tools} tool calls", flush=True)
            sh(task.get("cleanup", "true"), work); shutil.rmtree(work, ignore_errors=True)
        table.append((task["name"], runs))
    k = a.k
    print(f"\n{'task':32s} passes   pass^{k}")
    for name, runs in table: print(f"{name[:32]:32s} {sum(runs)}/{len(runs):<6} {'yes' if runs and all(runs) and len(runs) == k else 'no'}")
    n = len(table) or 1
    print(f"\npass^1 {sum(sum(r) for _, r in table) / max(1, sum(len(r) for _, r in table)):.0%}   pass^{k} {sum(1 for _, r in table if r and all(r) and len(r) == k) / n:.0%}")


if __name__ == "__main__":
    sys.exit(main())
