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
    if (session.error) {
      const messages = {
        authentication: 'Authentication is required.',
        authorization: 'This account is not authorised.',
        configuration: 'Classification services are temporarily unavailable.',
      };
      return sendJson(res, session.status, { error: messages[session.error] });
    }
    if (session.role !== 'management') {
      return sendJson(res, 403, { error: 'This endpoint is for management users.' });
    }

    const body = typeof req.body === 'string'
      ? (() => { try { return JSON.parse(req.body); } catch { return null; } })()
      : req.body;
    const complaintId = typeof body?.complaintId === 'string' ? body.complaintId : '';
    const action = body?.action === 'route' ? 'route' : 'recommend';
    const departmentId = typeof body?.departmentId === 'string' ? body.departmentId : '';
    if (!complaintId) return sendJson(res, 400, { error: 'A complaint is required.' });
    if (action === 'route' && !departmentId) {
      return sendJson(res, 400, { error: 'A department is required for routing.' });
    }

    try {
      const complaintResult = await session.supabase
        .from('complaints')
        .select('id, category, description, location')
        .eq('id', complaintId)
        .single();
      if (complaintResult.error || !complaintResult.data) {
        return sendJson(res, 404, { error: 'Complaint not found.' });
      }

      const recommendation = await classifyWithGemini(complaintResult.data, env);
      let recommendedDepartmentId = null;
      if (action === 'recommend' || departmentId) {
        let departmentName = recommendation.departmentName;
        if (action === 'route') {
          const selectedDepartment = await session.supabase
            .from('departments')
            .select('name')
            .eq('id', departmentId)
            .eq('is_active', true)
            .single();
          if (selectedDepartment.error || !selectedDepartment.data) {
            return sendJson(res, 400, { error: 'Choose an active department.' });
          }
          departmentName = selectedDepartment.data.name;
        }
        const departmentResult = await session.supabase
          .from('departments')
          .select('id')
          .eq('name', departmentName)
          .eq('is_active', true)
          .single();
        if (!departmentResult.error && departmentResult.data) {
          recommendedDepartmentId = departmentResult.data.id;
        }
      }

      const updateValues = action === 'route'
        ? {
            department_id: departmentId,
            ai_recommended_department_id: recommendedDepartmentId,
            classification_status: 'succeeded',
            classification_confidence: recommendation.confidence,
            classification_explanation: 'Confirmed by a management user; the recommendation is not automated.',
            classified_at: new Date().toISOString(),
          }
        : {
            ai_recommended_department_id: recommendedDepartmentId,
            classification_status: recommendation.status,
            classification_confidence: recommendation.confidence || null,
            classification_explanation: recommendation.explanation,
            classified_at: new Date().toISOString(),
          };

      const update = await session.supabase
        .from('complaints')
        .update(updateValues)
        .eq('id', complaintId);
      if (update.error) throw update.error;

      return sendJson(res, 200, {
        complaintId,
        action,
        recommendation,
        departmentId: action === 'route' ? departmentId : (recommendedDepartmentId || null),
      });
    } catch (error) {
      logger.error('Complaint classification failed.');
      return sendJson(res, 503, { error: 'The recommendation could not be saved.' });
    }
  };
}

const handler = createHandler();
handler.createHandler = createHandler;
module.exports = handler;
