/**
 * JSON Schema conversion for agent tools (Zod 4's built-in `z.toJSONSchema`).
 */
import { z } from "zod";
import { type ToolDefinition, toolList } from "./tools";

export type JsonSchema = Record<string, unknown>;

/**
 * Converts any Zod schema to a JSON Schema object describing its *input*
 * shape (fields with defaults are optional). The `$schema` key is removed
 * because OpenAI and MCP clients do not want it.
 */
export function zodToJsonSchema(schema: z.ZodType): JsonSchema {
  const json = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as JsonSchema;
  const { $schema: _ignored, ...rest } = json;
  return rest;
}

/** JSON Schema for a tool's arguments (always `type: "object"`). */
export function toolInputJsonSchema(tool: ToolDefinition): JsonSchema {
  const schema = zodToJsonSchema(tool.input);
  return { type: "object", properties: {}, ...schema };
}

/** OpenAI Responses API / Agents SDK function tool shape. */
export interface OpenAIResponsesTool {
  type: "function";
  name: string;
  description: string;
  parameters: JsonSchema;
  strict: false;
}

/** OpenAI Chat Completions function tool shape. */
export interface OpenAIChatTool {
  type: "function";
  function: { name: string; description: string; parameters: JsonSchema };
}

export function toOpenAITools(format: "responses"): OpenAIResponsesTool[];
export function toOpenAITools(format: "chat"): OpenAIChatTool[];
export function toOpenAITools(
  format: "responses" | "chat" = "responses",
): OpenAIResponsesTool[] | OpenAIChatTool[] {
  if (format === "chat") {
    return toolList.map((t) => ({
      type: "function" as const,
      function: { name: t.name, description: t.description, parameters: toolInputJsonSchema(t) },
    }));
  }
  return toolList.map((t) => ({
    type: "function" as const,
    name: t.name,
    description: t.description,
    parameters: toolInputJsonSchema(t),
    strict: false as const,
  }));
}

/** MCP `tools/list` entries (for servers that register raw JSON Schema). */
export function toMcpToolList(): Array<{
  name: string;
  title: string;
  description: string;
  inputSchema: JsonSchema;
  annotations: { readOnlyHint: boolean };
}> {
  return toolList.map((t) => ({
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: toolInputJsonSchema(t),
    annotations: { readOnlyHint: t.readOnly },
  }));
}
