import 'dotenv/config';
import { App } from '@slack/bolt';
import { runAgent } from './agent';
import { formatAgentResponse, formatError, thinkingMessage } from './slack';

const app = new App({
  token: process.env.SLACK_BOT_TOKEN,
  appToken: process.env.SLACK_APP_TOKEN,
  signingSecret: process.env.SLACK_SIGNING_SECRET,
  socketMode: true,
});

const TARGET_CHANNEL = process.env.SLACK_CHANNEL ?? 'rubber-duck';

/**
 * Check whether a channel ID matches the configured SLACK_CHANNEL name.
 */
async function isTargetChannel(client: any, channelId: string): Promise<boolean> {
  try {
    const info = await client.conversations.info({ channel: channelId });
    return info.channel?.name === TARGET_CHANNEL;
  } catch {
    return false;
  }
}

/**
 * Core handler: post a thinking message, run the agent, then update with the result.
 */
async function handleMessage(client: any, channelId: string, threadTs: string, text: string) {
  // Post the "thinking" placeholder in the thread
  const thinking = await client.chat.postMessage({
    channel: channelId,
    thread_ts: threadTs,
    blocks: thinkingMessage(),
    text: 'Rubber Duck is investigating...',
  });

  try {
    const result = await runAgent(text);

    await client.chat.update({
      channel: channelId,
      ts: thinking.ts,
      blocks: formatAgentResponse(result),
      text: result.summary,
    });
  } catch (err: any) {
    const errorMsg = err?.message ?? 'An unexpected error occurred';

    await client.chat.update({
      channel: channelId,
      ts: thinking.ts,
      blocks: formatError(errorMsg),
      text: `Error: ${errorMsg}`,
    });
  }
}

// Listen for regular messages in the target channel
app.message(async ({ message, client }) => {
  // Skip bot messages to avoid loops
  if ('bot_id' in message || (message as any).subtype === 'bot_message') {
    return;
  }

  if (!('text' in message) || !message.text) {
    return;
  }

  const channelId = message.channel;

  if (!(await isTargetChannel(client, channelId))) {
    return;
  }

  const threadTs = ('thread_ts' in message ? message.thread_ts : message.ts) as string;
  await handleMessage(client, channelId, threadTs, message.text);
});

// Listen for @mentions as a secondary trigger
app.event('app_mention', async ({ event, client }) => {
  const threadTs = event.thread_ts ?? event.ts;
  await handleMessage(client, event.channel, threadTs, event.text);
});

// Start the app
(async () => {
  await app.start();
  console.log(':duck: Rubber Duck is online!');
})();
