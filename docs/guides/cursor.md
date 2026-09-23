# Cursor Guide

Use Iranti with Cursor through:
- `iranti cursor-setup` to scaffold the project's Cursor files
- `iranti integrate cursor` as an alias for the same flow
- `iranti mcp` as the MCP server Cursor launches
- `iranti cursor-hook` as the `sessionStart` hook Cursor runs at the start of each chat

This guide is written for the installed-package path.

## Prerequisites

- `npm install -g iranti`
- Cursor with Agent chat (hooks need Cursor 1.7 or later)
- a running Iranti database, set up with `iranti setup`
- a project binding created with `iranti project init`

```bash
cd /path/to/your/project
iranti project init . --instance local --agent-id cursor_agent
iranti cursor-setup
```

Then reload Cursor, open **Settings > MCP**, and confirm the `iranti` server is enabled with its tools listed.

## What `cursor-setup` writes

All three files are project-local and merged with anything already there. Other MCP servers, other hooks, and unknown keys are kept. Running it again is a no-op.

| File | Purpose |
|---|---|
| `.cursor/mcp.json` | Registers `iranti mcp` over stdio, pinned to this project's `.env.iranti`. No database URL is stored in the file. |
| `.cursor/rules/iranti.mdc` | An always-applied rule: handshake at chat start, attend before and after each reply, search before saying "I don't know", write durable findings. |
| `.cursor/hooks.json` | A `sessionStart` hook running `iranti cursor-hook --event sessionStart`. |

## How memory reaches the model

Cursor has two ways in, and they are not equally strong:

1. **At chat start (deterministic).** Cursor's `sessionStart` hook is the only agent hook whose output is added to the conversation (`additional_context`). `iranti cursor-hook` uses it to inject an `[Iranti Session Memory]` block holding the project's most recently updated facts (from `IRANTI_MEMORY_ENTITY`). This happens whether or not the model decides to call a tool.
2. **During the chat (instruction-driven).** Cursor's `beforeSubmitPrompt` hook can only allow or block a prompt. It cannot add context. So per-turn recall relies on the rule telling the agent to call `iranti_attend` and `iranti_search`, the same way Codex and Copilot work.

The hook fails open. If the binding or database is unavailable, it prints `{}` and exits 0, so a broken setup never blocks a chat.

## Sharing memory with Claude Code, Codex, and Copilot

All hosts bound to the same instance and memory entity read and write the same store. A fact written from Claude Code shows up in the next Cursor chat's session block, and Cursor's `iranti_write` calls are visible to the other hosts.

## Options

```bash
iranti cursor-setup [--project-env <path>] [--agent cursor_agent] [--source Cursor] [--provider openai] [--local-script] [--no-hook]
```

- `--no-hook` skips `.cursor/hooks.json` (MCP and rule only).
- `--local-script` points Cursor at a repo build (`node dist/scripts/...`) instead of the installed `iranti` command. Setup also falls back to this when the `iranti` on your PATH has no `cursor-hook` command (0.4.1 and earlier).
- `IRANTI_CURSOR_MAX_FACTS` (default 8, max 20) caps the facts injected at chat start.

## Checking the hook by hand

```bash
echo '{"hook_event_name":"sessionStart","workspace_roots":["'"$PWD"'"]}' | iranti cursor-hook --event sessionStart
```

It should print one JSON line with an `additional_context` field.

## Notes

- Iranti exposes 16 MCP tools. Cursor limits how many tools can be active at once, so if you run many MCP servers, check that `iranti` is still enabled.
- Some reads (for example `iranti_query`) are gated until `iranti_attend` has been called for the turn. The error message tells the agent to attend and retry, and the rule tells it to attend first.
