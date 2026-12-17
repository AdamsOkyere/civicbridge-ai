const { authenticateStaff } = require('../../lib/staffAuth');

const ALLOWED_STATUSES = new Set([
  'submitted', 'acknowledged', 'in_progress', 'awaiting_info', 'resolved', 'closed',
]);

function sendJson(res, status, payload) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.status(status).json(payload);
}

function createHandler({ env = process.env, logger = console, auth = authenticateStaff } = {}) {
  return async function staffComplaints(req, res) {
    const session = await auth(req, env);
    if (session.error) {
      const messages = {
        authentication: 'Authentication is required.',
        authorization: 'This account is not authorised.',
        configuration: 'Staff services are temporarily unavailable.',
      };
      return sendJson(res, session.status, { error: messages[session.error] });
    }
    if (session.role !== 'staff') {
      return sendJson(res, 403, { error: 'This endpoint is for department staff.' });
    }

    if (req.method === 'GET') {
      try {
        const url = new URL(req.url || 'http://localhost', 'http://localhost');
        const search = url.searchParams.get('search')?.trim().slice(0, 100) || '';
        const status = url.searchParams.get('status')?.trim() || '';
        const from = url.searchParams.get('from')?.trim() || '';
        const to = url.searchParams.get('to')?.trim() || '';
        let query = session.supabase
          .from('complaints')
          .select('id, reference_number, category, description, location, status, created_at, updated_at, citizens(full_name, phone, email)')
          .eq('department_id', session.departmentId)
          .order('created_at', { ascending: false });
        if (ALLOWED_STATUSES.has(status)) query = query.eq('status', status);
        if (/^\d{4}-\d{2}-\d{2}$/.test(from)) query = query.gte('created_at', `${from}T00:00:00Z`);
        if (/^\d{4}-\d{2}-\d{2}$/.test(to)) query = query.lte('created_at', `${to}T23:59:59Z`);
        if (search) query = query.or(`reference_number.ilike.%${search}%,location.ilike.%${search}%,category.ilike.%${search}%`);
        const result = await query.limit(100);
        if (result.error) throw result.error;
        const departments = session.canReassign
          ? await session.supabase
              .from('departments')
              .select('id, name')
              .eq('is_active', true)
              .order('name')
          : { data: [] };
        if (departments.error) throw departments.error;
        return sendJson(res, 200, {
          complaints: result.data || [],
          departments: departments.data || [],
        });
      } catch (error) {
        logger.error('Staff complaint list failed.');
        return sendJson(res, 503, { error: 'The complaint list could not be loaded.' });
      }
    }

    if (req.method === 'POST') {
      const body = typeof req.body === 'string'
        ? (() => { try { return JSON.parse(req.body); } catch { return null; } })()
        : req.body;
      const complaintId = typeof body?.complaintId === 'string' ? body.complaintId : '';
      const status = typeof body?.status === 'string' ? body.status : '';
      const publicUpdate = typeof body?.publicUpdate === 'string' ? body.publicUpdate.trim() : '';
      const note = typeof body?.note === 'string' ? body.note.trim() : '';
      const departmentId = typeof body?.departmentId === 'string' ? body.departmentId : '';
      if (!complaintId || !ALLOWED_STATUSES.has(status)) {
        return sendJson(res, 400, { error: 'Choose a valid complaint status.' });
      }
      if (publicUpdate.length > 2000 || note.length > 5000) {
        return sendJson(res, 400, { error: 'The update or note is too long.' });
      }

      try {
        const current = await session.supabase
          .from('complaints')
          .select('id')
          .eq('id', complaintId)
          .eq('department_id', session.departmentId)
          .single();
        if (current.error || !current.data) return sendJson(res, 404, { error: 'Complaint not found.' });

        const updateValues = { status };
        if (departmentId) {
          if (!session.canReassign) {
            return sendJson(res, 403, { error: 'This account cannot reassign complaints.' });
          }
          const department = await session.supabase
            .from('departments')
            .select('id')
            .eq('id', departmentId)
            .eq('is_active', true)
            .single();
          if (department.error || !department.data) {
            return sendJson(res, 400, { error: 'Choose an active department.' });
          }
          updateValues.department_id = departmentId;
        }

        const update = await session.supabase
          .from('complaints')
          .update(updateValues)
          .eq('id', complaintId)
          .eq('department_id', session.departmentId);
        if (update.error) throw update.error;

        if (publicUpdate) {
          const latestHistory = await session.supabase
            .from('complaint_status_history')
            .select('id')
            .eq('complaint_id', complaintId)
            .order('created_at', { ascending: false })
            .limit(1)
            .single();
          if (!latestHistory.error && latestHistory.data) {
            await session.supabase
              .from('complaint_status_history')
              .update({ public_update: publicUpdate })
              .eq('id', latestHistory.data.id);
          }
        }
        if (note) {
          const noteResult = await session.supabase
            .from('complaint_notes')
            .insert({ complaint_id: complaintId, author_id: session.userId, note });
          if (noteResult.error) throw noteResult.error;
        }
        return sendJson(res, 200, { status: 'updated' });
      } catch (error) {
        logger.error('Staff complaint update failed.');
        return sendJson(res, 503, { error: 'The complaint could not be updated.' });
      }
    }

    res.setHeader('Allow', 'GET, POST');
    return sendJson(res, 405, { error: 'Method not allowed.' });
  };
}

const handler = createHandler();
handler.createHandler = createHandler;
module.exports = handler;
