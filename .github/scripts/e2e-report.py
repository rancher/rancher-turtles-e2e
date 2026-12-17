#!/usr/bin/env python3
"""Markdown pass/fail report of UI-E2E runs whose title contains the given text: e2e-report.py <text>

Cancelled runs are skipped and passed runs only listed. For failed runs, the failed tests and their errors
come from the `test-results-*` artifacts of master-e2e.yaml, or the failed step if no test failed.
"""

import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

WORKFLOWS = ["ui-e2e.yaml", "ui-e2e-multi-tags.yaml"]
LIMIT = 100  # most recent completed runs listed per workflow


def gh(*args, check=True):
    return subprocess.run(["gh", *args], check=check, capture_output=True, text=True).stdout


def cell(text):
    """Make text safe for a table cell; `<` is escaped outside `code` spans only, where entities show literally."""
    parts = text.split("`") if text.count("`") % 2 == 0 else [text]
    return "`".join(p if i % 2 else p.replace("<", "&lt;") for i, p in enumerate(parts)).replace("|", "\\|")


def analyze(run, workdir):
    """One entry per e2e job (i.e. per tag) of a failed run."""
    run_id, dest = str(run["databaseId"]), Path(workdir, str(run["databaseId"]))
    gh("run", "download", run_id, "-p", "test-results-*", "-D", str(dest), check=False)  # no results: fine
    results = {}  # tags -> specs, main run before after-upgrade
    for f in sorted(dest.glob("*/*.json"), key=lambda f: (f.name.startswith("after-upgrade"), f.name)):
        spec = json.loads(f.read_text())
        results.setdefault(spec["tags"], []).append(spec)

    groups = {}  # jobs of each master-e2e call: "ui / e2e" (ui-e2e) or "ui (@short) / e2e" (multi-tags)
    for job in json.loads(gh("run", "view", run_id, "--json", "jobs"))["jobs"]:
        caller, sep, _ = job["name"].partition(" / ")
        if sep:
            groups.setdefault(caller, []).append(job)

    entries = []
    for caller, jobs in groups.items():
        m = re.search(r"\((@[^)]+)\)", caller)  # multi-tags only; a ui-e2e run has a single results artifact
        tag = m.group(1) if m else ""
        failed = next((f"{j['name']}: " + next((s["name"] for s in j["steps"] if s["conclusion"] == "failure"), j["conclusion"])
                       for j in jobs if j["conclusion"] == "failure"), None)
        specs = next((s for tags, s in results.items() if set(tag.split()) <= set(tags.split())), []) if failed else []
        tests = [dict(t, spec=s["spec"], phase=s["phase"]) for s in specs for t in s["tests"] if t["state"] == "failed"]
        entries.append({"run": run, "tag": tag, "failed": failed, "tests": tests})
    return entries


def result(entry):
    if not entry["failed"]:
        return "✅ passed"
    if not entry["tests"]:
        return f"❌ {cell(entry['failed'])}"
    lines = []
    for t in entry["tests"]:
        error = next((line.strip() for line in (t["error"] or "").splitlines() if line.strip()), "(no error message)")
        upgrade = ", after upgrade" if t["phase"] == "after-upgrade" else ""
        lines.append(f"<li>{cell(' > '.join(t['title']))} (`{t['spec']}`{upgrade})<br>↳ {cell(error[:200])}</li>")
    return f"❌ {len(lines)} failed test(s)<ul>{''.join(lines)}</ul>"  # Markdown lists don't work in table cells


def main():
    text = sys.argv[1]
    entries = []
    with tempfile.TemporaryDirectory() as workdir:
        for workflow in WORKFLOWS:
            for run in json.loads(gh("run", "list", "--workflow", workflow, "--status", "completed", "--limit", str(LIMIT),
                                     "--json", "databaseId,displayTitle,conclusion,url")):
                if run["conclusion"] == "cancelled" or text.lower() not in run["displayTitle"].lower():
                    continue
                if run["conclusion"] == "success":
                    entries.append({"run": run, "tag": "", "failed": None, "tests": []})
                else:
                    entries += analyze(run, workdir)

    passed = sum(not e["failed"] for e in entries)
    print(f"# {'✅' if entries and passed == len(entries) else '❌'} UI-E2E test report: `{text}`\n")
    print(f"Runs whose title contains `{text}`, from the last {LIMIT} completed runs of each workflow: **{passed}/{len(entries)} "
          f"e2e job(s) passed, {sum(len(e['tests']) for e in entries)} failed test(s)**.\n")
    print("| Run | Tag | Result |\n|---|---|---|")
    for e in entries:
        tag = f"`{e['tag']}`" if e["tag"] else ""
        print(f"| [{cell(e['run']['displayTitle'])}]({e['run']['url']}) | {tag} | {result(e)} |")


if __name__ == "__main__":
    main()
