/*
 * OpenAI Chat Completions with Structured Outputs (json_schema, strict).
 * LLM_MODEL must be set to a model that supports structured outputs.
 */

export function createOpenAiProvider({ apiKey, model, http, baseUrl = 'https://api.openai.com/v1' }) {
    if (!model) {
        throw new Error('LLM_MODEL is required for the OpenAI provider (choose a model that supports structured outputs)');
    }

    return {
        name: 'openai',
        model,

        async generateJson({ system, user, schema, schemaName, maxTokens = 4000 }) {
            const data = await http.post(
                `${baseUrl}/chat/completions`,
                {
                    model,
                    temperature: 0,
                    max_completion_tokens: maxTokens,
                    messages: [
                        { role: 'system', content: system },
                        { role: 'user', content: user }
                    ],
                    response_format: {
                        type: 'json_schema',
                        json_schema: { name: schemaName, strict: true, schema }
                    }
                },
                {
                    headers: {
                        Authorization: `Bearer ${apiKey}`,
                        'Content-Type': 'application/json'
                    }
                }
            );

            const choice = data?.choices?.[0];

            if (choice?.message?.refusal) {
                throw new Error(`OpenAI refused: ${String(choice.message.refusal).slice(0, 200)}`);
            }
            if (choice?.finish_reason === 'length') {
                throw new Error('OpenAI response truncated (length)');
            }

            let parsed;
            try {
                parsed = JSON.parse(choice?.message?.content ?? '');
            } catch {
                throw new Error('OpenAI returned non-JSON content');
            }

            return {
                data: parsed,
                usage: {
                    inputTokens: data.usage?.prompt_tokens ?? null,
                    outputTokens: data.usage?.completion_tokens ?? null
                }
            };
        }
    };
}
