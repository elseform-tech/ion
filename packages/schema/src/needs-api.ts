/** A confirmation the current daemon still accepts from the user. */
export type ConfirmationInfo = {
  suggestionId: string;
  ionId: string;
  question: string;
  yes: string;
  detail?: string;
};

export type NeedInfo = {
  needId: string;
  chatId: string;
  runId: string;
  projectId: string | null;
  kind: string;
  summary: string;
  /** The exact input the agent sent (command, path, URL…), or why it asks, not its own description. */
  detail: string | null;
  /** An agent's question: the choices you pick from. */
  choices?: { label: string; consequence: string; recommended?: boolean }[];
  /** ion's own question about a tool call it stopped. */
  blocked?: boolean;
  /** Its answer can't be remembered (the action's input was cut): no Remember. */
  noRemember?: true;
  /** ion's own question about its sandbox (a hook's write, a server's start): nothing follows its answer in the chat. */
  sandbox?: true;
  /** In an ion thread: the project's ion's one line of context. */
  via?: { note: string };
  raisedAt: string;
};
