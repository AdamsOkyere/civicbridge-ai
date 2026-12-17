const { authenticateStaff } = require('../../lib/staffAuth');

function sendJson(res, status, payload) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.status(status).json(payload);
}

function createHandler({ env = process.env, logger = console, auth = authenticateStaff } = {}) {
  return async function managementSummary(req, res) {
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      return sendJson(res, 405, { error: 'Method not allowed.' });
    }
    const session = await auth(req, env);
    if (session.error) {
      const messages = {
        authentication: 'Authentication is required.',
        authorization: 'This account is not authorised.',
        configuration: 'Management services are temporarily unavailable.',
      };
      return sendJson(res, session.status, { error: messages[session.error] });
    }
    if (session.role !== 'management') {
      return sendJson(res, 403, { error: 'This endpoint is for management users.' });
    }

    try {
      const url = new URL(req.url || 'http://localhost', 'http://localhost');
      const from = url.searchParams.get('from')?.trim() || '';
      const to = url.searchParams.get('to')?.trim() || '';
      let complaintQuery = session.supabase
          .from('complaints')
          .select('id, status, department_id, ai_recommended_department_id, classification_status, classification_confidence, classification_explanation, category, location, created_at, resolved_at')
          .order('created_at', { ascending: false });
      if (/^\d{4}-\d{2}-\d{2}$/.test(from)) complaintQuery = complaintQuery.gte('created_at', `${from}T00:00:00Z`);
      if (/^\d{4}-\d{2}-\d{2}$/.test(to)) complaintQuery = complaintQuery.lte('created_at', `${to}T23:59:59Z`);
      const [complaints, departments] = await Promise.all([
        complaintQuery.limit(1000),
        session.supabase
          .from('departments')
          .select('id, name')
          .eq('is_active', true),
      ]);
      if (complaints.error) throw complaints.error;
      if (departments.error) throw departments.error;

      const rows = complaints.data || [];
      const counts = {
        total: rows.length,
        submitted: 0,
        acknowledged: 0,
        in_progress: 0,
        awaiting_info: 0,
        resolved: 0,
        closed: 0,
      };
      rows.forEach((row) => {
        if (Object.prototype.hasOwnProperty.call(counts, row.status)) counts[row.status] += 1;
      });
      const departmentCounts = (departments.data || []).map((department) => ({
        id: department.id,
        name: department.name,
        count: rows.filter((row) => row.department_id === department.id).length,
      }));
      const categoryCounts = Object.entries(rows.reduce((totals, row) => {
        totals[row.category] = (totals[row.category] || 0) + 1;
        return totals;
      }, {})).map(([name, count]) => ({ name, count })).sort((left, right) => right.count - left.count);
      const locationCounts = Object.entries(rows.reduce((totals, row) => {
        if (row.location) totals[row.location] = (totals[row.location] || 0) + 1;
        return totals;
      }, {})).map(([name, count]) => ({ name, count })).sort((left, right) => right.count - left.count);
      const resolvedCount = counts.resolved + counts.closed;
      counts.pending = counts.submitted + counts.acknowledged + counts.awaiting_info;
      counts.unassigned = rows.filter((row) => !row.department_id).length;
      counts.resolution_rate = rows.length ? Math.round((resolvedCount / rows.length) * 100) : 0;
      return sendJson(res, 200, {
        counts,
        departmentCounts,
        categoryCounts,
        locationCounts: locationCounts.slice(0, 10),
        recent: rows.slice(0, 20),
        dateRange: { from: from || null, to: to || null },
      });
    } catch (error) {
      logger.error('Management summary failed.');
      return sendJson(res, 503, { error: 'Management data could not be loaded.' });
    }
  };
}

const handler = createHandler();
handler.createHandler = createHandler;
module.exports = handler;
