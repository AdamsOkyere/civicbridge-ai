const { authenticateStaff } = require('../../lib/staffAuth');
const { classifyWithGemini } = require('../../lib/geminiClassification');

function sendJson(res, status, payload) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.status(status).json(payload);
}

function createHandler({ env = process.env, logger = console, auth = authenticateStaff } = {}) {
  return async function classificationHandler(req, res) {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return sendJson(res, 405, { error: 'Method not allowed.' });
    }
    const session = await auth(req, env);
    if (session.error) return sendJson(res, session.status, { error: 'Authentication is required.' });
    if (!['staff', 'management'].includes(session.role)) {
      return sendJson(res, 403, { error: 'Not authorised.' });
    }
    const body = typeof req.body === 'string'
      ? (() => { try { return JSON.parse(req.body); } catch { return null; } })()
      : req.body;
    const complaintId = typeof body?.complaintId === 'string' ? body.complaintId : '';
    if (!complaintId) return sendJson(res, 400, { error: 'A complaint is required.' });

    try {
      const complaint = await session.supabase
        .from('complaints')
        .select('id, category, description, location')
        .eq('id', complaintId)
        .single();
      if (complaint.error || !complaint.data) return sendJson(res, 404, { error: 'Complaint not found.' });

      const result = await classifyWithGemini(complaint.data, env);
      const department = await session.supabase
        .from('departments')
        .select('id')
        .eq('name', result.departmentName)
        .eq('is_active', true)
        .single();

      const update = await session.supabase
        .from('complaints')
        .update({
          ai_recommended_department_id: department.data?.id || null,
          classification_status: result.status,
          classification_confidence: result.confidence || null,
          classification_explanation: result.explanation,
          classified_at: new Date().toISOString(),
        })
        .eq('id', complaintId);
      if (update.error) throw update.error;
      return sendJson(res, 200, { recommendation: result });
    } catch (error) {
      logger.error('Complaint classification request failed.');
      return sendJson(res, 503, { error: 'Classification could not be completed.' });
    }
  };
}

const handler = createHandler();
handler.createHandler = createHandler;
handler.registerClassificationHandler = registerClassificationHandler;
module.exports = handler;
