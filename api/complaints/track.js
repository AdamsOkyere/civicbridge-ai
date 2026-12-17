const { createClient } = require('@supabase/supabase-js');

function sendJson(res, status, payload) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.status(status).json(payload);
}

function createHandler({
  makeClient = createClient,
  env = process.env,
  logger = console,
} = {}) {
  return async function trackComplaint(req, res) {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return sendJson(res, 405, { error: 'Method not allowed.' });
    }

    const contentType = req.headers?.['content-type']?.split(';')[0].trim().toLowerCase();
    if (contentType !== 'application/json') {
      return sendJson(res, 415, { error: 'Send a JSON request.' });
    }

    const body = typeof req.body === 'string' ? (() => {
      try { return JSON.parse(req.body); } catch { return null; }
    })() : req.body;
    const referenceNumber = typeof body?.referenceNumber === 'string'
      ? body.referenceNumber.trim().toUpperCase()
      : '';

    if (!/^CB-[A-F0-9]{24}$/.test(referenceNumber)) {
      return sendJson(res, 400, { error: 'Enter a valid complaint reference number.' });
    }

    const supabaseUrl = env.SUPABASE_URL;
    const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !serviceRoleKey) {
      logger.error('Complaint tracking is not configured.');
      return sendJson(res, 503, { error: 'Complaint tracking is temporarily unavailable.' });
    }

    let supabase;
    try {
      supabase = makeClient(supabaseUrl, serviceRoleKey, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
    } catch (error) {
      logger.error('Complaint tracking could not initialize its database client.');
      return sendJson(res, 503, { error: 'Complaint tracking is temporarily unavailable.' });
    }

    let result;
    try {
      result = await supabase.rpc('track_complaint', {
        p_reference_number: referenceNumber,
      });
    } catch (error) {
      logger.error('Complaint tracking request failed.');
      return sendJson(res, 503, { error: 'We could not check the complaint. Please try again.' });
    }
    if (result.error) {
      logger.error('Complaint tracking database request failed:', result.error.code || 'unknown error');
      return sendJson(res, 503, { error: 'We could not check the complaint. Please try again.' });
    }

    const complaint = Array.isArray(result.data) ? result.data[0] : null;
    if (!complaint) {
      return sendJson(res, 404, { error: 'No complaint was found for that reference number.' });
    }

    return sendJson(res, 200, {
      referenceNumber: complaint.reference_number,
      category: complaint.category,
      location: complaint.location,
      status: complaint.status,
      createdAt: complaint.created_at,
      updatedAt: complaint.updated_at,
      history: complaint.history || [],
    });
  };
}

const handler = createHandler();
handler.createHandler = createHandler;
module.exports = handler;
