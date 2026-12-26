import { ENV } from "./env";
import { invokeAnthropic } from "./anthropic";

export type Role = "system" | "user" | "assistant" | "tool" | "function";

export type TextContent = {
  type: "text";
  text: string;
};

export type ImageContent = {
  type: "image_url";
  image_url: {
    url: string;
    detail?: "auto" | "low" | "high";
  };
};

export type FileContent = {
  type: "file_url";
  file_url: {
    url: string;
    mime_type?: "audio/mpeg" | "audio/wav" | "application/pdf" | "audio/mp4" | "video/mp4" ;
  };
};

export type MessageContent = string | TextContent | ImageContent | FileContent;

export type Message = {
  role: Role;
  content: MessageContent | MessageContent[];
  name?: string;
  tool_call_id?: string;
};

export type Tool = {
  type: "function";
  function: {
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
  };
};

export type ToolChoicePrimitive = "none" | "auto" | "required";
export type ToolChoiceByName = { name: string };
export type ToolChoiceExplicit = {
  type: "function";
  function: {
    name: string;
  };
};

export type ToolChoice =
  | ToolChoicePrimitive
  | ToolChoiceByName
  | ToolChoiceExplicit;

export type InvokeParams = {
  messages: Message[];
  tools?: Tool[];
  toolChoice?: ToolChoice;
  tool_choice?: ToolChoice;
  maxTokens?: number;
  max_tokens?: number;
  outputSchema?: OutputSchema;
  output_schema?: OutputSchema;
  responseFormat?: ResponseFormat;
  response_format?: ResponseFormat;
  model?: string;
  thinking?: Record<string, unknown>;
  reasoning?: Record<string, unknown>;
};

export type ToolCall = {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
};

export type InvokeResult = {
  id: string;
  created: number;
  model: string;
  choices: Array<{
    index: number;
    message: {
      role: Role;
      content: string | Array<TextContent | ImageContent | FileContent>;
      tool_calls?: ToolCall[];
    };
    finish_reason: string | null;
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
};

export type JsonSchema = {
  name: string;
  schema: Record<string, unknown>;
  strict?: boolean;
};

export type OutputSchema = JsonSchema;

export type ResponseFormat =
  | { type: "text" }
  | { type: "json_object" }
  | { type: "json_schema"; json_schema: JsonSchema };

const ensureArray = (
  value: MessageContent | MessageContent[]
): MessageContent[] => (Array.isArray(value) ? value : [value]);

const normalizeContentPart = (
  part: MessageContent
): TextContent | ImageContent | FileContent => {
  if (typeof part === "string") {
    return { type: "text", text: part };
  }

  if (part.type === "text") {
    return part;
  }

  if (part.type === "image_url") {
    return part;
  }

  if (part.type === "file_url") {
    return part;
  }

  throw new Error("Unsupported message content part");
};

const normalizeMessage = (message: Message) => {
  const { role, name, tool_call_id } = message;

  if (role === "tool" || role === "function") {
    const content = ensureArray(message.content)
      .map(part => (typeof part === "string" ? part : JSON.stringify(part)))
      .join("\n");

    return {
      role,
      name,
      tool_call_id,
      content,
    };
  }

  const contentParts = ensureArray(message.content).map(normalizeContentPart);

  // If there's only text content, collapse to a single string for compatibility
  if (contentParts.length === 1 && contentParts[0].type === "text") {
    return {
      role,
      name,
      content: contentParts[0].text,
    };
  }

  return {
    role,
    name,
    content: contentParts,
  };
};

const normalizeToolChoice = (
  toolChoice: ToolChoice | undefined,
  tools: Tool[] | undefined
): "none" | "auto" | ToolChoiceExplicit | undefined => {
  if (!toolChoice) return undefined;

  if (toolChoice === "none" || toolChoice === "auto") {
    return toolChoice;
  }

  if (toolChoice === "required") {
    if (!tools || tools.length === 0) {
      throw new Error(
        "tool_choice 'required' was provided but no tools were configured"
      );
    }

    if (tools.length > 1) {
      throw new Error(
        "tool_choice 'required' needs a single tool or specify the tool name explicitly"
      );
    }

    return {
      type: "function",
      function: { name: tools[0].function.name },
    };
  }

  if ("name" in toolChoice) {
    return {
      type: "function",
      function: { name: toolChoice.name },
    };
  }

  return toolChoice;
};

// Repointed to the internal AI sidecar (Python FastAPI) which wraps the
// Emergent universal LLM key and exposes an OpenAI-compatible endpoint.

/** Rough AI usage meter (chars/4 ≈ tokens; each image ≈ 1,000 tokens) — used to price an edit. */
export const aiMeter = { calls: 0, inTok: 0, outTok: 0 };
function meter(params: InvokeParams, res: InvokeResult) {
  let chars = 0, images = 0;
  for (const m of params.messages) for (const p of Array.isArray(m.content) ? m.content : [m.content]) {
    if (typeof p === "string") chars += p.length; else if (p.type === "text") chars += p.text.length; else images++;
  }
  const out = res.choices?.[0]?.message?.content;
  aiMeter.calls++;
  aiMeter.inTok += res.usage?.prompt_tokens ?? Math.round(chars / 4) + images * 1000;
  aiMeter.outTok += res.usage?.completion_tokens ?? Math.round((typeof out === "string" ? out.length : 0) / 4);
}

export async function invokeLLM(params: InvokeParams): Promise<InvokeResult> {
  const res = await invokeLLMRaw(params);
  meter(params, res);
  return res;
}

async function invokeLLMRaw(params: InvokeParams): Promise<InvokeResult> {
  // Anthropic-only: never fall back to the Emergent sidecar / Universal Key.
  if (ENV.anthropicApiKey === "") {
    throw new Error("ANTHROPIC_API_KEY is required for Post AI edits. Set ANTHROPIC_API_KEY in the server environment.");
  }
  return invokeAnthropic({ ...params, model: params.model ?? ENV.aiModel });
}

export type ModelsResponse = { models: { id: string; object: string; owned_by: string }[] };

export async function listLLMModels(): Promise<ModelsResponse> {
  // Anthropic-only: report the configured model, no Emergent sidecar call.
  return { models: [{ id: ENV.aiModel, object: "model", owned_by: "anthropic" }] };
}
