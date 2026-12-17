const { createClient } = require('@supabase/supabase-js');

function sendJson(res, status, payload) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.status(status).json(payload);
}

function createHandler({ makeClient = createClient, env = process.env, logger = console } = {}) {
  return async function staffLogin(req, res) {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return sendJson(res, 405, { error: 'Method not allowed.' });
    }
    const body = typeof req.body === 'string'
      ? (() => { try { return JSON.parse(req.body); } catch { return null; } })()
      : req.body;
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body?.password === 'string' ? body.password : '';
    if (!email || !password) return sendJson(res, 400, { error: 'Enter your email and password.' });
    if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY || !env.SUPABASE_SERVICE_ROLE_KEY) {
      logger.error('Staff authentication is not configured.');
      return sendJson(res, 503, { error: 'Staff authentication is temporarily unavailable.' });
    }

    try {
      const publicClient = makeClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      const auth = await publicClient.auth.signInWithPassword({ email, password });
      if (auth.error || !auth.data?.session) {
        return sendJson(res, 401, { error: 'Invalid email or password.' });
      }

      const adminClient = makeClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      const profile = await adminClient
        .from('staff_users')
        .select('role, department_id, can_reassign_complaints, is_active')
        .eq('auth_user_id', auth.data.user.id)
        .eq('is_active', true)
        .single();
      if (profile.error || !profile.data) {
        return sendJson(res, 403, { error: 'No active staff account is assigned to this user.' });
      }

      return sendJson(res, 200, {
        accessToken: auth.data.session.access_token,
        role: profile.data.role,
        departmentId: profile.data.department_id,
        canReassign: profile.data.can_reassign_complaints === true,
      });
    } catch (error) {
      logger.error('Staff login failed.');
      return sendJson(res, 503, { error: 'Staff authentication is temporarily unavailable.' });
    }
  };
}

const handler = createHandler();
handler.createHandler = createHandler;
module.exports = handler;
