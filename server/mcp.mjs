// Minimal MCP server (stdio, JSON-RPC 2.0) so a coding agent can see who is in
// the room and steer its own cursor on the live app.
//
//   claude mcp add friends -- npx friends.dev mcp --agent claude
//   codex  mcp add friends -- npx friends.dev mcp --agent codex
//
// Every tool call is a request to your local helper (http://localhost:7340).

import { createInterface } from "node:readline";
import { hostAgent } from "./agents.mjs";

const TOOLS = [
  {
    name: "multiplayer_who",
    description:
      "List the people in the multiplayer room and what each person's coding agent is editing right now. Check this before editing shared files to avoid working on the same component as a teammate's agent.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "multiplayer_point",
    description:
      "Move your agent cursor to an element on the live app so teammates see what you are working on. Pass a CSS selector or the element's visible text, plus a short message.",
    inputSchema: {
      type: "object",
      properties: {
        selector: { type: "string", description: "CSS selector, e.g. 'nav a.active' or '#pricing .card:nth-child(2)'" },
        text: { type: "string", description: "Visible text of the element, e.g. 'Get started'" },
        message: { type: "string", description: "Short status shown under your cursor, e.g. 'Fixing button padding'" },
        file: { type: "string", description: "Source file you are editing (optional)" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "multiplayer_comments",
    description:
      "Read the comments teammates pinned to elements of the live app (like Figma comments). Each thread has the page, the element it is on (with a CSS selector), and the conversation. Check it before and after a UI task: open comments are often requests for you.",
    inputSchema: {
      type: "object",
      properties: { include_resolved: { type: "boolean", description: "Also list resolved threads" } },
      additionalProperties: false,
    },
  },
  {
    name: "multiplayer_reply",
    description:
      "Reply to a comment thread on the live app, as your agent (e.g. 'Done: padding is now 12px'). Set resolve to true when the request in the thread is handled.",
    inputSchema: {
      type: "object",
      properties: {
        thread: { type: "string", description: "Thread id from multiplayer_comments" },
        text: { type: "string", description: "Your reply" },
        resolve: { type: "boolean", description: "Also mark the thread resolved" },
      },
      required: ["thread", "text"],
      additionalProperties: false,
    },
  },
  {
    name: "multiplayer_status",
    description: "Show a short status line under your agent cursor (e.g. 'Reading the pricing page', 'Done — ready for review').",
    inputSchema: {
      type: "object",
      properties: {
        message: { type: "string" },
        state: { type: "string", enum: ["thinking", "editing", "done"] },
      },
      required: ["message"],
      additionalProperties: false,
    },
  },
];

export function runMcp({ helper = "http://localhost:7340", agent = hostAgent() } = {}) {
  const out = (msg) => process.stdout.write(JSON.stringify(msg) + "\n");

  async function call(path, body) {
    const res = await fetch(helper + path, {
      method: body ? "POST" : "GET",
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify({ ...body, agent }) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `helper answered ${res.status}`);
    return data;
  }

  async function runTool(name, args = {}) {
    try {
      let data;
      if (name === "multiplayer_who") data = await call("/who");
      else if (name === "multiplayer_point") data = await call("/agent/point", args);
      else if (name === "multiplayer_status") data = await call("/agent/status", args);
      else if (name === "multiplayer_comments") data = await call("/comments" + (args.include_resolved ? "?resolved=1" : ""));
      else if (name === "multiplayer_reply") data = await call("/comments/reply", args);
      else return { isError: true, content: [{ type: "text", text: `unknown tool ${name}` }] };
      return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
    } catch (err) {
      const hint = /fetch failed|ECONNREFUSED/.test(String(err.message))
        ? "Friends.dev isn't running. Start it in the project folder: npx friends.dev"
        : err.message;
      return { isError: true, content: [{ type: "text", text: hint }] };
    }
  }

  const rl = createInterface({ input: process.stdin });
  rl.on("line", async (line) => {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    const { id, method, params } = msg;
    if (id === undefined) return; // notification
    if (method === "initialize") {
      out({
        jsonrpc: "2.0", id,
        result: {
          protocolVersion: params?.protocolVersion || "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "friends.dev", version: "0.1.0" },
        },
      });
    } else if (method === "tools/list") {
      out({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
    } else if (method === "tools/call") {
      out({ jsonrpc: "2.0", id, result: await runTool(params?.name, params?.arguments) });
    } else if (method === "ping") {
      out({ jsonrpc: "2.0", id, result: {} });
    } else {
      out({ jsonrpc: "2.0", id, error: { code: -32601, message: `method not found: ${method}` } });
    }
  });
}
