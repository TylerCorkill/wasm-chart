# wasm-chart

Architecture and project decisions: `docs/decisions.md`. Where a ticket cites "the architecture plan", it means the original plan, which is kept outside the repo.

## Tickets

- Every ticket is written with the grooming loop: the `/groom` skill (`.claude/skills/groom/SKILL.md`), which uses the `junior-engineer` subagent. No ticket is created, filed or started without it.
- Ticket IDs are Linear issue identifiers, never a numbering scheme of our own. `/groom` creates the Linear issue first to get the ID.
  - Linear team: **WART** (https://linear.app/theboiler/team/WART/overview)
  - Linear project: **MVP 0.1** (https://linear.app/theboiler/project/mvp-01-3818c3aa47dd), for milestones M0–M5
  - Statuses: `Backlog` while grooming → `Todo` when ready
- Tickets live in `docs/tickets/<LINEAR-ID>-slug.md`, from `docs/tickets/TEMPLATE.md`. The repo file is the source of truth; Linear gets the final text when the ticket is ready.
- A ticket is ready only when it needs no further input from the project owner. All questions are asked during grooming and their answers recorded in the ticket's *Decisions* section.
- When implementing a `ready` ticket, don't ask the owner questions. The answer is in the ticket; if it really isn't, follow the ticket's *If something unforeseen comes up* section.
