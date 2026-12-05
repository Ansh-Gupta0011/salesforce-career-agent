/*
 * Anthropic Messages API. Structured output via a forced tool call:
 * the model must call `schemaName` with arguments matching the JSON schema.
 */

export const DEFAULT_MODEL = 'claude-haiku-5-5';

export function createAnthropicProvider({ apiKey, model = DEFAULT_MODEL, http }) {
    return {
        name: 'anthropic',
        model,

        async generateJson({ system, user, schema, schemaName, maxTokens = 4000 }) {
            const data = await http.post(
                'https://api.anthropic.com/v1/messages',
                {
                    model,
                    max_tokens: maxTokens,
                    temperature: 0,
                    system,
                    messages: [{ role: 'user', content: user }],
                    tools: [{ name: schemaName, description: 'Record the extracted job facts.', input_schema: schema }],
                    tool_choice: { type: 'tool', name: schemaName }
                },
                {
                    headers: {
                        'x-api-key': apiKey,
                        'anthropic-version': '2023-06-01',
                        'content-type': 'application/json'
                    }
                }
            );

            if (data?.stop_reason === 'max_tokens') {
                throw new Error('Anthropic response truncated (max_tokens reached)');
            }

            const toolUse = (data?.content || []).find(block => block.type === 'tool_use' && block.name === schemaName);

            if (!toolUse) {
                throw new Error(`Anthropic response had no ${schemaName} tool call (stop_reason: ${data?.stop_reason})`);
            }

            return {
                data: toolUse.input,
                usage: {
                    inputTokens: data.usage?.input_tokens ?? null,
                    outputTokens: data.usage?.output_tokens ?? null
                }
            };
        }
    };
}
