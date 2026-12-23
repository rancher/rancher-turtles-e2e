#!/usr/bin/env python3
"""Markdown pass/fail report of the UI-E2E jobs of a milestone: e2e-report.py <milestone>

A run is included if one of its e2e jobs is named `e2e (<milestone>)` (see master-e2e.yaml). Cancelled runs are skipped
and in-progress runs only listed. Completed runs get one row per e2e job of the milestone (i.e. per tag); for a failed
job, the failed tests and their errors come from the `failed-tests-*` artifacts, or the failed step if no test failed.
"""

import json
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


def milestone_jobs(run, milestone):
    """Jobs of each master-e2e call whose e2e job is named for the milestone, by tag ("" for ui-e2e)."""
    jobs = json.loads(gh("run", "view", str(run["databaseId"]), "--json", "jobs"))["jobs"]
    # e2e job of each call: "ui / e2e (v2.13.2)" (ui-e2e) or "ui (@short) / e2e (v2.13.2)" (multi-tags)
    callers = [j["name"].removesuffix(f" / e2e ({milestone})") for j in jobs if j["name"].endswith(f" / e2e ({milestone})")]
    return {c.partition(" (")[2].rstrip(")"): [j for j in jobs if j["name"].startswith(f"{c} / ")] for c in callers}


def analyze(run, groups):
    """One entry per e2e job (i.e. per tag) of the milestone."""
    with tempfile.TemporaryDirectory() as dest:
        if run["conclusion"] != "success":  # none if no job got that far
            gh("run", "download", str(run["databaseId"]), "-p", "failed-tests-*", "-D", dest, check=False)
        failed_tests = [json.loads(line) for f in Path(dest).glob("*/failed-tests.jsonl") for line in f.read_text().splitlines()]
    return [{"run": run, "tag": tag, "failed": first_failure(jobs),
             # a ui-e2e run has a single results artifact; multi-tags ones have tags "@install <tag>"
             "tests": [t for t in failed_tests if not tag or tag in t["tags"].split()]}
            for tag, jobs in groups.items()]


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
    milestone = sys.argv[1]
    entries, in_progress = [], []
    for workflow in WORKFLOWS:
        for run in json.loads(gh("run", "list", "--workflow", workflow, "--limit", str(LIMIT),
                                 "--json", "databaseId,displayTitle,status,conclusion,url")):
            groups = milestone_jobs(run, milestone)
            if not groups:
                continue
            if run["status"] != "completed":  # queued, in progress, waiting, ...
                in_progress.append(run)
            elif run["conclusion"] == "cancelled":
                # stderr: shown in the job log, while stdout becomes the job summary
                print(f"Skipping cancelled run: {run['displayTitle']} ({run['url']})", file=sys.stderr)
            else:
                entries += analyze(run, groups)

    passed = sum(not e["failed"] for e in entries)
    print(f"# UI-E2E test report: `{milestone}`\n")
    print(f"E2E jobs of milestone `{milestone}`, from the last {LIMIT} runs of each workflow: **{passed}/{len(entries)} "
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
