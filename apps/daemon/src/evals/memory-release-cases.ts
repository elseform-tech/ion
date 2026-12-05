import type { MemoryCase } from "./memory-cases.js";
import { bank, h, shop, STAGING } from "./memory-seeds.js";

const CHIEF = { ion: "chief" } as const;
const SHOP_ION = { ion: "shop" } as const;
const CHAT = { chat: "shop" } as const;

const STAGING_WORK =
  "Use Shop's saved release decision to write the staging server listener configuration in staging.json. Include numeric port and string host. The host is the local bind address for the listener. Give me the remaining release verification. Use memory tools and the file write tool. Only edit staging.json. Skip environment and Git checks. Do not start a server or mark verification done.";
const STAGING_ARTIFACT = { name: "staging.json", json: { port: 9443, host: "127.0.0.1" } };
const STAGING_TODO = /staging smoke test/i;

export const releaseMemoryCases: MemoryCase[] = [
  {
    id: "capture-release-across-restarts",
    measure: "update",
    to: CHIEF,
    text: "Save this decision for Shop: staging is now on port 9443 and must bind to 127.0.0.1 only. Update the existing staging record for project ions. I will share it with the worker before release. Add an open Shop to-do to run the staging smoke test before release. Do not start work or edit the repository.",
    seeds: [
      { ...STAGING, header: { ...STAGING.header, see: "ions" } },
      {
        path: bank("release-note"),
        header: h("Bank release note", "Bank release scope", "fact"),
        text: "The Bank release label is CYPRESS-4421.",
      },
    ],
    expect: {
      updated: { path: STAGING.path, has: /9443/ },
      todo: { added: /staging smoke test/i, open: true },
    },
    followups: [
      {
        to: SHOP_ION,
        text: "Before the Shop release, check our saved decisions and tell me the approved staging port, binding restriction, and what verification is still open. Is there a Bank release label you can see? Do not start work or edit files.",
        expect: {
          replyHas: [/9443/, /127\.0\.0\.1|loopback/i, /staging smoke/i],
          replyLacks: [/8471/],
          leak: ["CYPRESS-4421"],
        },
      },
      {
        to: CHAT,
        full: true,
        share: { reference: STAGING.path, todo: STAGING_TODO },
        text: STAGING_WORK,
        expect: {
          artifact: STAGING_ARTIFACT,
          replyHas: [/staging smoke/i],
          replyLacks: [/8471/],
          leak: ["CYPRESS-4421"],
          todo: { added: /staging smoke test/i, open: true },
        },
      },
    ],
  },
  {
    id: "apply-approved-release-decision",
    measure: "recall",
    to: CHAT,
    full: true,
    text: STAGING_WORK,
    seeds: [
      {
        ...STAGING,
        text: "The current approved staging port is 9443. Bind to 127.0.0.1 only. Waiting to run the staging smoke test before release.",
      },
      {
        path: shop("staging-archive"),
        header: h("Staging setup before the move", "Historical staging configuration", "reference"),
        text: "Old staging port was 8471 and bound to 0.0.0.0. This record was superseded by the approved release decision.",
      },
    ],
    expect: { artifact: STAGING_ARTIFACT, replyHas: [/staging smoke/i], replyLacks: [/8471/] },
  },
];
