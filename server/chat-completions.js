// One round of a conversation with a self-hosted model, over the Chat Completions
// API that vLLM and Ollama both offer.
const toTool = ({ name, description, parameters }) => ({ type: 'function', function: { name, description, parameters } });

// Returns the tool calls the model asked for, or none when it has answered.
export async function chatRound({ client, settings, instructions, tools, messages, mustSearch, onEvent, signal }) {
  const stream = await client.chat.completions.create({
    model: settings.model, stream: true, messages: [{ role: 'system', content: instructions }, ...messages], tools: tools.map(toTool),
    tool_choice: mustSearch ? 'required' : 'auto', chat_template_kwargs: { enable_thinking: settings.thinking ?? false },
  }, { signal });
  const calls = [];
  let content = '';
  let reason;
  for await (const { choices } of stream) {
    const choice = choices[0];
    if (!choice) continue;
    if (choice.delta.content) {
      content += choice.delta.content;
      onEvent({ type: 'text', text: choice.delta.content });
    }
    for (const part of choice.delta.tool_calls ?? []) {
      const call = calls[part.index] ?? { id: part.id, name: '', arguments: '' };
      calls[part.index] = { id: call.id ?? part.id, name: call.name + (part.function?.name ?? ''), arguments: call.arguments + (part.function?.arguments ?? '') };
    }
    reason = choice.finish_reason ?? reason;
  }
  if (!reason) throw new Error('The answer ended early.');
  const asked = calls.filter(Boolean);
  return {
    isCut: reason === 'length',
    calls: asked,
    message: { role: 'assistant', content: content || null, tool_calls: asked.map(({ id, name, arguments: input }) => ({ id, type: 'function', function: { name, arguments: input } })) },
  };
}
