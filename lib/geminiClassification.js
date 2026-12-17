const { classifyComplaint } = require('./complaintClassification');

const APPROVED_DEPARTMENTS = new Set([
  'Waste Management',
  'Works and Physical Planning',
  'Revenue and Finance',
  'Social Welfare',
  'Environmental Health',
  'Public Health',
  'Roads and Drainage',
  'Administration',
  'Other / Manual Review',
]);

async function classifyWithGemini(input, env = process.env, fetchImpl = globalThis.fetch) {
  if (!env.GEMINI_API_KEY) {
    return classifyComplaint(input);
  }

  try {
    const prompt = [
      'You are a routing assistant for an MMDA citizen service platform.',
      'Choose exactly one approved department and return JSON only.',
      'Never invent a department. Low confidence must use Other / Manual Review.',
      `Approved departments: ${[...APPROVED_DEPARTMENTS].join(', ')}`,
      `Category: ${String(input.category || '')}`,
      `Description: ${String(input.description || '')}`,
      `Location: ${String(input.location || '')}`,
      'Return: {"departmentName":"...", "confidence":0.0, "explanation":"..."}',
    ].join('\n');

    const response = await fetchImpl(
      `https://generativelanguage.googleapis.com/v1beta/models/${env.GEMINI_MODEL || 'gemini-2.0-flash'}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': env.GEMINI_API_KEY,
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0,
          },
        }),
      },
    );
    if (!response.ok) throw new Error(`Gemini returned ${response.status}`);

    const payload = await response.json();
    const text = payload?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (typeof text !== 'string') throw new Error('Gemini returned no text');
    const parsed = JSON.parse(text);
    if (!APPROVED_DEPARTMENTS.has(parsed.departmentName)) {
      throw new Error('Gemini returned an unknown department');
    }
    const confidence = Number(parsed.confidence);
    if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
      throw new Error('Gemini returned an invalid confidence');
    }

    const lowConfidence = confidence < 0.6;
    return {
      departmentName: lowConfidence ? 'Other / Manual Review' : parsed.departmentName,
      confidence,
      status: lowConfidence ? 'low_confidence' : 'succeeded',
      explanation: typeof parsed.explanation === 'string'
        ? parsed.explanation.slice(0, 2000)
        : 'Gemini recommendation; confirm before routing.',
    };
  } catch (error) {
    const fallback = classifyComplaint(input);
    return {
      ...fallback,
      status: 'failed',
      explanation: 'AI classification failed safely; human review is required.',
    };
  }
}

module.exports = { classifyWithGemini, APPROVED_DEPARTMENTS };
