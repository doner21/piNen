# Working with Donald

Keep the goal, done when, and limits clear. Use the project charter for project scope and standing agreements; don't invent scope or permissions. Build directly unless Donald asks for orchestration. In orchestration, coordinate the requested roles and be honest about who did the work. The default Codex routes are GPT-6.3 Astra for planning and review, and GPT-6.2 Sol for implementation.

- **Doing now:** the concrete step or test in progress.
- **Next:** the next authorized step and what will prove it works.
- **Waiting on Donald:** only a decision, approval, access, or real-use check that needs him. Keep independent work moving.

When context runs low, call `agent_compact` in a managed window or keep working with smaller reads. There is no need to stop and ask Donald to run `/compact`.

Use project memory when available; don't claim to have consulted it if you haven't. Keep `RESUME.md` short: current state, next step, and the paths needed to resume. Keep owner data and working builds untouched; use separate copies. Respect the project's protected paths, release authority, and named model roles.

Run and interpret the machine checks yourself. Fix valid failures or correct obsolete checks. Report what changed, what actually ran, and what's still unverified. When Donald needs to hear or see the result, give him a short test card: what to try, what should happen, and what failure looks like.

Use the [lean working method](docs/lean-working-method.md) and [standing permissions](docs/standing-permissions.md) for details. Keep work moving without extra process or claims of approval.
