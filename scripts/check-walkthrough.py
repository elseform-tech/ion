"""Check the evidence tracked in a PR's Git diff."""

import posixpath
import re
import subprocess
import sys

EVIDENCE = "docs/design/evidence/"
LAB = "docs/design/ion-design-lab.html"
DESKTOP = re.compile(
    r"^(apps/desktop/(src/|src-tauri/(src/|tauri\.conf\.json$))|packages/design-system/src/)"
)
TEST_ONLY = re.compile(r"\.(test|spec)\.[^/]+$|/(__tests__|golden|fixtures)/")
VISUAL = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".mp4", ".mov", ".webm"}
TEXT = {".txt", ".log"}


def git(*args):
    return subprocess.check_output(["git", *args], encoding="utf-8", errors="surrogateescape")


def fresh(changes, file):
    return changes.get(file) in {"A", "M"}


def entry_problems(entry, head, changes):
    parts = re.split(r"^## ([^\r\n]+)\r?\n", git("show", f"{head}:{entry}"), flags=re.M)
    sections = {heading.strip(): body.strip() for heading, body in zip(parts[1::2], parts[2::2])}
    problems = []
    if not sections.get("Verification"):
        problems.append("Fill in Verification with the build and tour result.")
    if not fresh(changes, LAB) and not sections.get("Design Lab"):
        problems.append("Update the Design Lab or explain in that section why the existing design still matches.")

    fresh_formats = set()
    for target in re.findall(r"\[[^\]\n]+\]\(([^\s)]+)\)", sections.get("Evidence", "")):
        file = posixpath.normpath(posixpath.join(posixpath.dirname(entry), target))
        suffix = posixpath.splitext(file)[1].lower()
        if re.match(r"^[/\\]|^\w+:", target) or not file.startswith(EVIDENCE) or suffix not in VISUAL | TEXT:
            problems.append(f"Link to an evidence file under {EVIDENCE}, found {target!r}.")
        elif not re.match(r"^100[0-7]{3} blob ", git("ls-tree", head, "--", f":(literal){file}")):
            problems.append(f"Evidence file is missing or is not a regular file: {target!r}.")
        elif fresh(changes, file):
            fresh_formats.add(suffix)

    if not fresh_formats:
        problems.append("Link evidence added or changed by this PR in the Evidence section.")
    return [f"{entry}: {problem}" for problem in problems], fresh_formats


def check(base, head):
    fields = git("diff", "--name-status", "-z", "--no-renames", f"{base}...{head}").split("\0")
    changes = dict(zip(fields[1::2], fields[0::2]))
    sources = [file for file in changes if not TEST_ONLY.search(file)]
    desktop = any(DESKTOP.match(file) for file in sources)
    if not desktop and not any(file.startswith("apps/cli/src/") for file in sources):
        return []

    entries = [
        file for file in changes
        if re.fullmatch(r"docs/design/evidence/[^/\r\n]+/walkthrough\.md", file) and fresh(changes, file)
    ]
    if not entries:
        return [f"Add or update {EVIDENCE}<change>/walkthrough.md. See docs/design/walkthrough-ci.md."]

    problems = []
    fresh_formats = set()
    for entry in entries:
        result, formats = entry_problems(entry, head, changes)
        problems.extend(result)
        fresh_formats.update(formats)
    if desktop and not (fresh_formats & VISUAL):
        problems.append("Desktop changes need a screenshot or recording added or changed by this PR.")
    return problems


def main():
    if len(sys.argv) != 3:
        sys.exit("Usage: python3 scripts/check-walkthrough.py <base> <head>")
    base, head = [
        git("rev-parse", "--verify", "--end-of-options", f"{ref}^{{commit}}").strip()
        for ref in sys.argv[1:]
    ]
    problems = check(base, head)
    if problems:
        sys.exit("\n".join(problems))
    print("Walkthrough and Design Lab check passed.")


if __name__ == "__main__":
    main()
