import { AgentResult } from './agent';

const INTENT_EMOJI: Record<string, string> = {
  bug_report: ':bug:',
  feature_idea: ':bulb:',
  question: ':question:',
  other: ':speech_balloon:',
};

/**
 * Format the agent result into Slack Block Kit blocks for a rich message.
 */
export function formatAgentResponse(result: AgentResult): any[] {
  const emoji = INTENT_EMOJI[result.intent] ?? ':speech_balloon:';
  const blocks: any[] = [
    {
      type: 'header',
      text: {
        type: 'plain_text',
        text: `${emoji} ${result.summary}`,
        emoji: true,
      },
    },
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `*Summary:* ${result.summary}`,
      },
    },
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: result.response.length > 2900
          ? result.response.slice(0, 2900) + '...\n_(truncated)_'
          : result.response,
      },
    },
  ];

  if (result.pr_url) {
    blocks.push({
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `:link: *Pull Request:* <${result.pr_url}|View PR>`,
      },
    });
  }

  if (result.files_examined && result.files_examined.length > 0) {
    blocks.push({
      type: 'context',
      elements: [
        {
          type: 'mrkdwn',
          text: `*Files examined:* ${result.files_examined.join(', ')}`,
        },
      ],
    });
  }

  return blocks;
}

/**
 * Simple text formatting for errors — red-tinted error block.
 */
export function formatError(error: string): any[] {
  return [
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `:x: *Error:* ${error}`,
      },
    },
  ];
}

/**
 * "Thinking" message to post while the agent is working.
 */
export function thinkingMessage(): any[] {
  return [
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: ':duck: *Rubber Duck is investigating...*',
      },
    },
  ];
}
