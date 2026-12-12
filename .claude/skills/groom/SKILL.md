---
name: groom
description: The grooming loop, the required process for writing every ticket in this project. Drafts the ticket, then has the junior-engineer subagent interrogate it round after round; each answer is folded back into the ticket until the junior engineer returns READY with no questions left, so the user is never asked anything during implementation. Use whenever the user asks to write, create, file, draft, groom, refine or split a ticket, issue, story or task, or types /groom.
argument-hint: "<what the ticket is about> | <Linear ID or path of an existing ticket>"
---

# Grooming loop

Every ticket in this project is written through this loop. A ticket is done when a junior engineer who has never spoken to its author could build, verify and merge it alone, **without the user being asked a single question during implementation**. All of the user's input happens here, up front, and is written into the ticket.

```
draft ──► junior-engineer asks ──► answer & fold into ticket ──┐
              ▲                                                │
              └──────────── NOT READY ◄────────────────────────┘
                             READY ──► finalize
```

## 0. Set up

- **Ticket IDs come from Linear, never invented.** The Linear team (and project, if any) is set in `CLAUDE.md` under *Tickets*. If it's missing or still TBD, ask the user before going further.
- Tickets live in `docs/tickets/`, one Markdown file each, named `<LINEAR-ID>-short-slug.md` (e.g. `WART-14-log-scale-y-axis.md`). Start from `docs/tickets/TEMPLATE.md`.
- If `$ARGUMENTS` is a path or a Linear ID (e.g. `WART-14`) of an existing ticket, groom that one. Otherwise draft a new one from the user's description.

## 1. Draft and reserve the Linear ID

1. Check Linear for an existing issue covering the same thing (`list_issues` on the team with a keyword `query`). If one exists, groom that issue instead of creating a duplicate: use its ID, and seed the file from its description.
2. Otherwise create the Linear issue **before** writing the file (`save_issue` with the team, project if set, the ticket title, and a description of one line: "Being groomed. Not ready to start."). Put it in the team's backlog-type status (`list_issue_statuses` to find it). This is what reserves the ID: use the returned identifier (e.g. `WART-14`) and URL.
3. Create `docs/tickets/<ID>-slug.md` from the template, with `id: <ID>`, `tracker: <URL>`, `status: grooming`.
4. Fill it in from what the user said plus what you can learn from the repo (`docs/`, the code the ticket touches). Do not invent product decisions: where you don't know, write `TBD:` with the open question. The junior engineer will flag it and you'll resolve it in the loop.

When a ticket refers to other tickets (`depends-on`, splitting one into several), use their Linear IDs. If a split creates new tickets, create each one in Linear first to get its ID, and link them in Linear (blocking relations / parent) to match `depends-on`.

## 2. Ask the junior engineer

Spawn the `junior-engineer` subagent (Agent tool, `subagent_type: "junior-engineer"`). Give it **only**:

> Ticket: `docs/tickets/<ID>-slug.md`. Grooming round N. Read it and the repo, then return your questions in your required format.

Do not pass your reasoning, the user's conversation, or earlier rounds' answers. Use a **new** agent every round (not SendMessage), so it reads the ticket cold. If a question comes back that was answered in an earlier round, the answer didn't make it into the ticket: fix the ticket, not the agent.

If the `junior-engineer` type isn't available (agents load at session start), spawn `general-purpose` with the prompt: "Read `.claude/agents/junior-engineer.md` and follow it exactly as your instructions" followed by the line above.

## 3. Answer and fold back in

For each question, blocking first:

1. **Answerable from the repo or the user's request** → answer it yourself.
2. **A product, scope or design decision** → ask the user. Batch these: one AskUserQuestion with up to 4 questions per round, each with the junior's guess as an option where it's sensible. Never decide these silently.
3. **Out of scope** → say so explicitly in the ticket's *Out of scope* section, so the next round doesn't re-ask.

Clarifying questions get answered too, not waved through on the junior's guess: a guess becomes a decision only once it's written in the ticket (confirmed by the user if it's theirs to make).

Then **edit the ticket body** so the answer lives where an implementer would look for it (scope, behaviour, acceptance criteria…), and add every decision to the ticket's *Decisions* section as `Q → A (source)`. An answer that exists only in the log or in this conversation doesn't count.

Review the junior's *Assumptions* list too: write each correct one into *Decisions* so it's documented, and correct any wrong one.

Make sure the ticket's *If something unforeseen comes up* section says what the implementer does without asking (e.g. pick the simplest option that meets the acceptance criteria and record it in the PR; or stop and leave the ticket blocked). Ask the user which rule they want the first time; reuse it for later tickets unless they say otherwise.

Append the round to the ticket's *Grooming log*: each question, one line on how it was resolved, and who resolved it (`repo`, `user`, `author`).

## 4. Loop or stop

- `VERDICT: NOT READY` → go back to step 2 with round N+1.
- `VERDICT: READY` → step 5.
- **Circuit breaker:** there is no round limit. If two rounds in a row raise blocking questions on the same topic, stop and show the user the open blocking questions. The ticket is probably too big (offer to split it, grooming each part separately) or waiting on a decision only they can make.

Don't stop early on your own judgement that the remaining questions are "fine". Only the junior's READY, with both its blocking and clarifying lists empty, ends the loop.

## 5. Finalize

- Set `status: ready`, and `groomed: <today>, <N> rounds`.
- Update the Linear issue: description = the ticket body without the front matter and *Grooming log* (those stay in the repo file), plus a last line linking to `docs/tickets/<ID>-slug.md`. Move it to the team's unstarted "ready" status (e.g. Todo; check `list_issue_statuses`). Set its blocking relations to match `depends-on`.
- Tell the user: the Linear ID and link, the ticket path, rounds taken, and the decisions they made. A ready ticket carries no open questions; if you'd still need to ask them anything during implementation, it isn't ready.

The repo file is the source of truth during grooming; Linear gets the final text once at READY. If the ticket is later edited, edit the repo file and sync it to Linear the same way.
