#!/usr/bin/env python3
"""Markdown pass/fail report of UI-E2E runs whose title contains the given text: e2e-report.py <text>

Cancelled runs are skipped and in-progress runs only listed. Completed runs get one row per e2e job (i.e. per tag); for a
failed job, the failed tests and their errors come from the `failed-tests-*` artifacts of master-e2e.yaml, or the failed
step if no test failed.
"""

import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

WORKFLOWS = ["ui-e2e.yaml", "ui-e2e-multi-tags.yaml"]
LIMIT = 100  # most recent runs listed per workflow


def gh(*args, check=True):
    return subprocess.run(["gh", *args], check=check, capture_output=True, text=True).stdout


def cell(text):
    """Make text safe for a table cell; `<` is escaped outside `code` spans only, where entities show literally."""
    parts = text.split("`") if text.count("`") % 2 == 0 else [text]
    return "`".join(p if i % 2 else p.replace("<", "&lt;") for i, p in enumerate(parts)).replace("|", "\\|")


def first_failure(jobs):
    """"<job>: <failed step>" of the first failed job, or None."""
    return next((f"{j['name']}: " + next((s["name"] for s in j["steps"] if s["conclusion"] == "failure"), j["conclusion"])
                 for j in jobs if j["conclusion"] not in ("success", "skipped")), None)  # also timed_out, cancelled


def analyze(run, workdir):
    """One entry per e2e job (i.e. per tag) of a completed run."""
    run_id, dest = str(run["databaseId"]), Path(workdir, str(run["databaseId"]))
    if run["conclusion"] != "success":
        gh("run", "download", run_id, "-p", "failed-tests-*", "-D", str(dest), check=False)  # none if no job got that far
    results = {}  # tags -> failed tests, from one failed-tests.jsonl per failed e2e job
    for f in dest.glob("*/failed-tests.jsonl"):
        for line in f.read_text().splitlines():
            test = json.loads(line)
            results.setdefault(test["tags"], []).append(test)

    groups = {}  # jobs of each master-e2e call: "ui / e2e" (ui-e2e) or "ui (@short) / e2e" (multi-tags)
    all_jobs = json.loads(gh("run", "view", run_id, "--json", "jobs"))["jobs"]
    for job in all_jobs:
        caller, sep, _ = job["name"].partition(" / ")
        if sep:
            groups.setdefault(caller, []).append(job)

    entries = []
    for caller, jobs in groups.items():
        m = re.search(r"\((@[^)]+)\)", caller)  # multi-tags only; a ui-e2e run has a single results artifact
        tag = m.group(1) if m else ""
        failed = first_failure(jobs)
        tests = next((t for tags, t in results.items() if set(tag.split()) <= set(tags.split())), [])
        entries.append({"run": run, "tag": tag, "failed": failed, "tests": tests})
    if run["conclusion"] != "success" and not any(e["failed"] for e in entries):
        # failed outside the e2e jobs, e.g. in the multi-tags `prepare` job, or before any job ran (startup_failure)
        entries = [{"run": run, "tag": "", "failed": first_failure(all_jobs) or run["conclusion"], "tests": []}]
    return entries


def result(entry):
    if not entry["failed"]:
        return "✅ passed"
    if not entry["tests"]:
        return f"❌ {cell(entry['failed'])}"
    lines = []
    for t in entry["tests"]:
        upgrade = ", after upgrade" if t["phase"] == "after-upgrade" else ""
        lines.append(f"<li>{cell(' > '.join(t['title']))} (`{t['spec']}`{upgrade})<br>↳ <i>{cell(t['error'] or '(no error message)')}</i></li>")
    return f"❌ {len(lines)} failed test(s)<ul>{''.join(lines)}</ul>"  # Markdown lists don't work in table cells


def main():
    text = sys.argv[1]
    entries, in_progress = [], []
    with tempfile.TemporaryDirectory() as workdir:
        for workflow in WORKFLOWS:
            for run in json.loads(gh("run", "list", "--workflow", workflow, "--limit", str(LIMIT),
                                     "--json", "databaseId,displayTitle,status,conclusion,url")):
                if text.lower() not in run["displayTitle"].lower():
                    continue
                if run["status"] != "completed":  # queued, in progress, waiting, ...
                    in_progress.append(run)
                    continue
                if run["conclusion"] == "cancelled":
                    # stderr: shown in the job log, while stdout becomes the job summary
                    print(f"Skipping cancelled run: {run['displayTitle']} ({run['url']})", file=sys.stderr)
                    continue
                entries += analyze(run, workdir)

    passed = sum(not e["failed"] for e in entries)
    print(f"# UI-E2E test report: `{text}`\n")
    print(f"Runs whose title contains `{text}`, from the last {LIMIT} runs of each workflow: **{passed}/{len(entries)} "
          f"e2e job(s) passed, {sum(len(e['tests']) for e in entries)} failed test(s)"
          + (f", {len(in_progress)} run(s) in progress" if in_progress else "") + "**.\n")
    print("| Run | Tag | Result |\n|---|---|---|")
    for run in in_progress:  # not counted above, as they have no result yet
        print(f"| [{cell(run['displayTitle'])}]({run['url']}) |  | ⏳ in progress |")
    for e in entries:
        tag = f"`{e['tag']}`" if e["tag"] else ""
        print(f"| [{cell(e['run']['displayTitle'])}]({e['run']['url']}) | {tag} | {result(e)} |")


if __name__ == "__main__":
    main()
