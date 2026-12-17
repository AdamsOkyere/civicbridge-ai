const { createClient } = require('@supabase/supabase-js');

async function authenticateStaff(req, env = process.env) {
  const authorization = req.headers?.authorization;
  if (typeof authorization !== 'string' || !authorization.startsWith('Bearer ')) {
    return { error: 'authentication', status: 401 };
  }
  const token = authorization.slice(7).trim();
  if (!token || !env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    return { error: 'configuration', status: 503 };
  }

  try {
    const supabase = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data?.user) return { error: 'authentication', status: 401 };

    const profile = await supabase
      .from('staff_users')
      .select('role, department_id, can_reassign_complaints, is_active')
      .eq('auth_user_id', data.user.id)
      .eq('is_active', true)
      .single();
    if (profile.error || !profile.data) return { error: 'authorization', status: 403 };

    return {
      userId: data.user.id,
      role: profile.data.role,
      departmentId: profile.data.department_id,
      canReassign: profile.data.can_reassign_complaints === true,
      supabase,
    };
  } catch (error) {
    return { error: 'authentication', status: 503 };
  }
}

module.exports = { authenticateStaff };
