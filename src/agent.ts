import Anthropic from "@anthropic-ai/sdk";
import AnthropicBedrock from "@anthropic-ai/bedrock-sdk";
import { tools } from "./tools";
import { github } from "./github";

function createClient(): Anthropic {
  if (process.env.USE_BEDROCK === "1") {
    return new AnthropicBedrock({
      awsRegion: process.env.AWS_REGION || "us-east-1",
    }) as unknown as Anthropic;
  }
  return new Anthropic();
}

export interface AgentResult {
  response: string;
  intent: string;
  summary: string;
  pr_url?: string;
  files_examined: string[];
}

const SYSTEM_PROMPT = `You are Rubber Duck, an AI engineering agent that investigates and fixes code issues in GitHub repositories.

When you receive a message, follow this process:

1. **Classify the intent** — Always start by calling the classify_intent tool to determine if the message is a bug_report, feature_idea, question, or other. Provide a one-line summary.

2. **For bug reports:**
   - Search the codebase using search_code to find relevant files
   - Read the relevant files using read_file to understand the code
   - Perform root cause analysis and explain your reasoning
   - If you can identify a fix, create a pull request using create_pull_request
   - Summarize what you found and what you fixed

3. **For feature ideas:**
   - Analyze feasibility by searching for relevant existing code
   - Read related files to understand current architecture
   - Create a pull request with initial scaffolding or an implementation plan
   - Explain what you proposed and why

4. **For questions:**
   - Search and read code to find the answer
   - Provide a thorough, well-explained response with references to specific files and line numbers

5. **For other messages:**
   - Do your best to help, searching code if relevant

Always explain your reasoning as you go. Be thorough but concise.`;

const MAX_TOOL_CALLS = 25;
const MODEL = process.env.ANTHROPIC_MODEL || "us.anthropic.claude-sonnet-4-20250514-v1:0";
const MAX_TOKENS = 8096;

async function executeToolCall(
  toolName: string,
  toolInput: Record<string, unknown>
): Promise<string> {
  switch (toolName) {
    case "search_code":
      return JSON.stringify(
        await github.searchCode(
          toolInput.query as string,
          toolInput.repo as string
        )
      );

    case "read_file":
      return JSON.stringify(
        await github.readFile(
          toolInput.path as string,
          toolInput.repo as string,
          toolInput.ref as string | undefined
        )
      );

    case "list_directory":
      return JSON.stringify(
        await github.listDirectory(
          toolInput.path as string,
          toolInput.repo as string,
          toolInput.ref as string | undefined
        )
      );

    case "create_pull_request":
      return JSON.stringify(
        await github.createPullRequest({
          title: toolInput.title as string,
          body: toolInput.body as string,
          branchName: toolInput.branch_name as string,
          baseBranch: (toolInput.base_branch as string) || "main",
          files: toolInput.files as { path: string; content: string }[],
          repo: toolInput.repo as string | undefined,
        })
      );

    case "classify_intent":
      return JSON.stringify(toolInput);

    default:
      return JSON.stringify({ error: `Unknown tool: ${toolName}` });
  }
}

export async function runAgent(userMessage: string): Promise<AgentResult> {
  const client = createClient();

  const filesExamined: string[] = [];
  let intent = "other";
  let summary = "";
  let prUrl: string | undefined;

  const messages: Anthropic.MessageParam[] = [
    { role: "user", content: userMessage },
  ];

  let toolCallCount = 0;

  while (toolCallCount < MAX_TOOL_CALLS) {
    const response = await client.messages.create({
      model: MODEL,
      max_tokens: MAX_TOKENS,
      system: SYSTEM_PROMPT,
      tools,
      messages,
    });

    // Collect all tool_use blocks from the response
    const toolUseBlocks = response.content.filter(
      (block): block is Anthropic.ContentBlockParam & { type: "tool_use" } =>
        block.type === "tool_use"
    );

    // If no tool calls and stop reason is end_turn, we're done
    if (toolUseBlocks.length === 0 && response.stop_reason === "end_turn") {
      const textBlocks = response.content.filter(
        (block): block is Anthropic.TextBlock => block.type === "text"
      );
      const finalResponse = textBlocks.map((b) => b.text).join("\n");

      return {
        response: finalResponse,
        intent,
        summary,
        pr_url: prUrl,
        files_examined: filesExamined,
      };
    }

    // If there are tool calls, execute them
    if (toolUseBlocks.length > 0) {
      // Add the assistant's response to messages
      messages.push({ role: "assistant", content: response.content });

      const toolResults: Anthropic.ToolResultBlockParam[] = [];

      for (const toolUse of toolUseBlocks) {
        toolCallCount++;
        if (toolCallCount > MAX_TOOL_CALLS) {
          toolResults.push({
            type: "tool_result",
            tool_use_id: toolUse.id,
            content: JSON.stringify({
              error: "Maximum tool call limit reached",
            }),
            is_error: true,
          });
          continue;
        }

        const input = toolUse.input as Record<string, unknown>;

        // Track files examined via read_file calls
        if (toolUse.name === "read_file" && typeof input.path === "string") {
          filesExamined.push(input.path);
        }

        // Capture classify_intent results
        if (toolUse.name === "classify_intent") {
          if (typeof input.intent === "string") {
            intent = input.intent;
          }
          if (typeof input.summary === "string") {
            summary = input.summary;
          }
        }

        try {
          const result = await executeToolCall(toolUse.name, input);

          // Capture PR URL from create_pull_request results
          if (toolUse.name === "create_pull_request") {
            try {
              const parsed = JSON.parse(result);
              if (parsed.pr_url) {
                prUrl = parsed.pr_url;
              }
            } catch {
              // Ignore parse errors
            }
          }

          toolResults.push({
            type: "tool_result",
            tool_use_id: toolUse.id,
            content: result,
          });
        } catch (error) {
          toolResults.push({
            type: "tool_result",
            tool_use_id: toolUse.id,
            content: JSON.stringify({
              error:
                error instanceof Error ? error.message : "Unknown error",
            }),
            is_error: true,
          });
        }
      }

      messages.push({ role: "user", content: toolResults });
    }

    // If stop_reason is end_turn but there were tool uses processed above,
    // the loop continues to get the final response
    if (
      response.stop_reason === "end_turn" &&
      toolUseBlocks.length === 0
    ) {
      break;
    }
  }

  // If we hit the max tool call limit, extract whatever text we have
  const lastAssistantMsg = messages
    .filter((m) => m.role === "assistant")
    .pop();
  let fallbackResponse =
    "I reached the maximum number of tool calls. Here is what I found so far.";

  if (lastAssistantMsg && Array.isArray(lastAssistantMsg.content)) {
    const textParts = (
      lastAssistantMsg.content as Anthropic.ContentBlockParam[]
    )
      .filter(
        (block): block is Anthropic.TextBlock => block.type === "text"
      )
      .map((b) => b.text);
    if (textParts.length > 0) {
      fallbackResponse = textParts.join("\n");
    }
  }

  return {
    response: fallbackResponse,
    intent,
    summary,
    pr_url: prUrl,
    files_examined: filesExamined,
  };
}
