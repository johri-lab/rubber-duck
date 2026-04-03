import Anthropic from "@anthropic-ai/sdk";

export const tools: Anthropic.Tool[] = [
  {
    name: "search_code",
    description:
      "Search for code across a GitHub repository. Returns matching file paths and code snippets.",
    input_schema: {
      type: "object" as const,
      properties: {
        query: {
          type: "string",
          description: "The search query (code, filename, symbol, etc.)",
        },
        repo: {
          type: "string",
          description:
            "Repository in owner/repo format. Defaults to the repository from the environment.",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "read_file",
    description:
      "Read the contents of a specific file from a GitHub repository.",
    input_schema: {
      type: "object" as const,
      properties: {
        path: {
          type: "string",
          description: "The file path relative to the repository root.",
        },
        repo: {
          type: "string",
          description:
            "Repository in owner/repo format. Defaults to the repository from the environment.",
        },
        ref: {
          type: "string",
          description:
            "Git ref (branch name, tag, or commit SHA) to read the file from. Defaults to the default branch.",
        },
      },
      required: ["path"],
    },
  },
  {
    name: "list_directory",
    description:
      "List the files and subdirectories in a directory of a GitHub repository.",
    input_schema: {
      type: "object" as const,
      properties: {
        path: {
          type: "string",
          description:
            "The directory path relative to the repository root. Use empty string or '/' for the root.",
        },
        repo: {
          type: "string",
          description:
            "Repository in owner/repo format. Defaults to the repository from the environment.",
        },
        ref: {
          type: "string",
          description:
            "Git ref (branch name, tag, or commit SHA). Defaults to the default branch.",
        },
      },
      required: ["path"],
    },
  },
  {
    name: "create_pull_request",
    description:
      "Create a new branch with the specified file changes and open a pull request.",
    input_schema: {
      type: "object" as const,
      properties: {
        title: {
          type: "string",
          description: "The title of the pull request.",
        },
        body: {
          type: "string",
          description: "The body/description of the pull request.",
        },
        branch_name: {
          type: "string",
          description: "The name of the new branch to create.",
        },
        base_branch: {
          type: "string",
          description:
            "The base branch to create the PR against. Defaults to 'main'.",
          default: "main",
        },
        files: {
          type: "array",
          description: "The files to create or modify in the pull request.",
          items: {
            type: "object",
            properties: {
              path: {
                type: "string",
                description: "File path relative to the repository root.",
              },
              content: {
                type: "string",
                description: "The full content of the file.",
              },
            },
            required: ["path", "content"],
          },
        },
      },
      required: ["title", "body", "branch_name", "files"],
    },
  },
  {
    name: "classify_intent",
    description:
      "Classify the intent of a user message to determine how to handle it.",
    input_schema: {
      type: "object" as const,
      properties: {
        intent: {
          type: "string",
          enum: ["bug_report", "feature_idea", "question", "other"],
          description: "The classified intent of the user message.",
        },
        summary: {
          type: "string",
          description: "A one-line summary of the user message.",
        },
        target_repo: {
          type: "string",
          description:
            "The repository this message relates to, in owner/repo format.",
        },
      },
      required: ["intent", "summary"],
    },
  },
];
