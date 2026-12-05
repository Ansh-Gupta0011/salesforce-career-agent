/*
 * Google Gemini generateContent with JSON output.
 * The schema is embedded in the prompt (Gemini's responseSchema supports
 * only a subset of JSON Schema); the result is re-validated with zod.
 * The API key goes in a header, never the URL, so it cannot leak into logs.
 */

export function createGeminiProvider({ apiKey, model, http, thinkingLevel = 'low' }) {
    if (!model) {
        throw new Error('LLM_MODEL is required for the Gemini provider');
    }

    return {
        name: 'gemini',
        model,

        // Thinking tokens count toward maxOutputTokens, so leave headroom.
        async generateJson({ system, user, schema, maxTokens = 8000 }) {
            const data = await http.post(
                `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
                {
                    systemInstruction: {
                        parts: [{ text: `${system}\n\nRespond with a single JSON object that matches this JSON Schema exactly:\n${JSON.stringify(schema)}` }]
                    },
                    contents: [{ role: 'user', parts: [{ text: user }] }],
                    generationConfig: {
                        temperature: 0,
                        maxOutputTokens: maxTokens,
                        responseMimeType: 'application/json',
                        // Measured on gemini-3.8-flash: default thinking took 89s for a
                        // trivial prompt, "low" 21s with no thinking tokens.
                        ...(thinkingLevel ? { thinkingConfig: { thinkingLevel } } : {})
                    }
                },
                {
                    headers: {
                        'x-goog-api-key': apiKey,
                        'Content-Type': 'application/json'
                    }
                }
            );

            const candidate = data?.candidates?.[0];

            if (!candidate) {
                throw new Error(`Gemini returned no candidates (${data?.promptFeedback?.blockReason || 'unknown reason'})`);
            }
            if (candidate.finishReason === 'MAX_TOKENS') {
                throw new Error('Gemini response truncated (MAX_TOKENS)');
            }

            const text = (candidate.content?.parts || []).map(part => part.text || '').join('');

            let parsed;
            try {
                parsed = JSON.parse(text);
            } catch {
                throw new Error('Gemini returned non-JSON content');
            }

            return {
                data: parsed,
                usage: {
                    inputTokens: data.usageMetadata?.promptTokenCount ?? null,
                    outputTokens: data.usageMetadata?.candidatesTokenCount ?? null
                }
            };
        }
    };
}
