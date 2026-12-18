import type { IonClient } from "@ion/client/browser";
import { ChevronRight, Spinner } from "@ion/design-system";
import { useEffect, useState } from "react";

// Local copy only. Never render remote descriptions, schemas or example commands.
const github: Record<string, string> = {
  get_file_contents: "Read a file or browse a folder at a branch, tag or commit.",
  get_commit: "Inspect a commit and its changes.",
  get_label: "Look up a repository label.",
  get_latest_release: "Read the latest published release.",
  get_me: "View the signed-in GitHub profile.",
  get_release_by_tag: "Find a release by its tag.",
  get_tag: "Read a Git tag.",
  get_team_members: "See who belongs to a team.",
  get_teams: "Find teams you belong to.",
  issue_read: "Read an issue, its comments or related details.",
  list_branches: "Browse repository branches.",
  list_commits: "Browse commit history.",
  list_issue_fields: "Find fields available for issues.",
  list_issue_types: "See available issue types.",
  list_issues: "Browse issues in a repository.",
  list_pull_requests: "Browse pull requests in a repository.",
  list_releases: "Browse published versions.",
  list_repository_collaborators: "See who collaborates on a repository.",
  list_tags: "Browse repository tags.",
  pull_request_read: "Inspect a pull request, changes or reviews.",
  run_secret_scanning: "Check content for possible exposed secrets.",
  search_code: "Find matching code across repositories.",
  search_commits: "Find commits by query.",
  search_issues: "Find issues by query.",
  search_pull_requests: "Find pull requests by query.",
  search_repositories: "Find matching repositories.",
  search_users: "Find GitHub accounts.",
  ui_get: "Look up labels, assignees and other choices for GitHub forms.",
};
type Props = {
  login?: string | undefined;
  client: IonClient;
  label: string;
  name: string;
  part?: string;
  builtin?: boolean;
};
const readable = (s: string) =>
  s
    .replace(/[_.-]+/g, " ")
    .replace(/^./, (c) => c.toUpperCase())
    .replace(/^Ui /, "UI ");
export function AppActions(p: Props) {
  const [open, set] = useState(false);
  const [account, remember] = useState(p.login);
  if (p.login && p.login !== account) {
    if (account) set(false);
    remember(p.login);
  }
  return (
    <div className="app-actions">
      <button type="button" aria-expanded={open} aria-label={p.label + " tools"} onClick={() => set(!open)}>
        {p.label}
        <ChevronRight size={14} />
      </button>
      {open && <Actions {...p} />}
    </div>
  );
}

function Actions({ client, name, part, builtin }: Props) {
  const [tools, save] = useState<string[] | null>(null);
  const [failed, fail] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let live = true;
    const request = client.call("plugins.actions", part ? { name, part } : { name });
    request.then(
      (list) => live && save(list),
      () => live && fail(true),
    );
    return () => {
      live = false;
    };
  }, [client, name, part, attempt]);
  if (failed)
    return (
      <span role="alert">
        Couldn’t load tools{" "}
        <button
          type="button"
          onClick={() => {
            fail(false);
            retry(attempt + 1);
          }}
        >
          Retry
        </button>
      </span>
    );
  if (!tools) return <Spinner label="Loading tools" />;
  if (!tools.length) return <span role="status">No tools available</span>;
  return (
    <>
      <h5>Available tools · {tools.length}</h5>
      <dl>
        {tools.map((t) => (
          <div key={t}>
            <dt title={t}>{readable(t)}</dt>
            {builtin && Object.hasOwn(github, t) && <dd>{github[t]}</dd>}
          </div>
        ))}
      </dl>
    </>
  );
}
