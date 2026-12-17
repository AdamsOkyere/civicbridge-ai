const { createClient } = require('@supabase/supabase-js');

function sendJson(res, status, payload) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.status(status).json(payload);
}

function createHandler({ makeClient = createClient, env = process.env, logger = console, fetchImpl = globalThis.fetch } = {}) {
  return async function faqHandler(req, res) {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return sendJson(res, 405, { error: 'Method not allowed.' });
    }
    const body = typeof req.body === 'string'
      ? (() => { try { return JSON.parse(req.body); } catch { return null; } })()
      : req.body;
    const question = typeof body?.question === 'string' ? body.question.trim().slice(0, 500) : '';
    if (!question) return sendJson(res, 400, { error: 'Enter a service question.' });
    if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
      return sendJson(res, 503, { error: 'The assistant is temporarily unavailable.' });
    }

    try {
      const supabase = makeClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      const result = await supabase
        .from('service_knowledge_base')
        .select('question, answer, source_title, source_url')
        .eq('is_published', true)
        .not('verified_at', 'is', null)
        .limit(30);
      if (result.error) throw result.error;
      const entries = result.data || [];
      const words = question.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 3);
      const matches = entries
        .map((entry) => ({
          ...entry,
          score: words.reduce((total, word) =>
            total + (entry.question.toLowerCase().includes(word) ? 2 : 0)
            + (entry.answer.toLowerCase().includes(word) ? 1 : 0), 0),
        }))
        .sort((left, right) => right.score - left.score)
        .filter((entry) => entry.score > 0);

      if (matches[0]) {
        return sendJson(res, 200, {
          answer: matches[0].answer,
          sources: [{
            title: matches[0].source_title,
            url: matches[0].source_url,
          }],
          verified: true,
        });
      }

      return sendJson(res, 200, {
        answer: 'This answer could not be verified in the approved knowledge base. Please contact the appropriate human officer for guidance.',
        sources: [],
        verified: false,
      });
    } catch (error) {
      logger.error('Verified FAQ lookup failed.');
      return sendJson(res, 503, { error: 'The assistant could not check the approved information.' });
    }
  };
}

const handler = createHandler();
handler.createHandler = createHandler;
module.exports = handler;
