const crypto = require('node:crypto');
const { isIP } = require('node:net');
const { createClient } = require('@supabase/supabase-js');
const {
  MAX_REQUEST_BYTES,
  generateReferenceNumber,
  validateSubmission,
} = require('../../lib/complaintSubmission');
const { classifyWithGemini } = require('../../lib/geminiClassification');

function sendJson(res, status, payload) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.status(status).json(payload);
}

function requestIp(req) {
  const realIp = req.headers?.['x-real-ip'];
  if (typeof realIp === 'string' && isIP(realIp.trim())) return realIp.trim();

  const forwarded = req.headers?.['x-forwarded-for'];
  const forwardedValues = (Array.isArray(forwarded) ? forwarded.join(',') : forwarded)
    ?.split(',')
    .map((value) => value.trim());
  if (forwardedValues?.length === 1 && isIP(forwardedValues[0])) return forwardedValues[0];

  const socketIp = req.socket?.remoteAddress;
  return typeof socketIp === 'string' && isIP(socketIp) ? socketIp : null;
}

function parseBody(body) {
  if (typeof body !== 'string') return { value: body };
  try {
    return { value: JSON.parse(body) };
  } catch {
    return { error: true };
  }
}

function createHandler({
  makeClient = createClient,
  env = process.env,
  logger = console,
} = {}) {
  return async function submitComplaint(req, res) {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return sendJson(res, 405, { error: 'Method not allowed.' });
    }

    const contentType = req.headers?.['content-type']?.split(';')[0].trim().toLowerCase();
    if (contentType !== 'application/json') {
      return sendJson(res, 415, { error: 'Send complaint details as JSON.' });
    }

    const contentLength = Number(req.headers?.['content-length']);
    if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
      return sendJson(res, 413, { error: 'The request is too large.' });
    }

    const parsedBody = parseBody(req.body);
    if (parsedBody.error || !parsedBody.value || typeof parsedBody.value !== 'object') {
      return sendJson(res, 400, { error: 'The request body must be valid JSON.' });
    }
    if (Buffer.byteLength(JSON.stringify(parsedBody.value), 'utf8') > MAX_REQUEST_BYTES) {
      return sendJson(res, 413, { error: 'The request is too large.' });
    }

    const supabaseUrl = env.SUPABASE_URL;
    const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !serviceRoleKey) {
      logger.error('Complaint submission is not configured.');
      return sendJson(res, 503, { error: 'Complaint submission is temporarily unavailable.' });
    }

    const ip = requestIp(req);
    if (!ip) {
      logger.error('Complaint submission request had no verifiable client IP.');
      return sendJson(res, 503, { error: 'Complaint submission is temporarily unavailable.' });
    }

    const identifierHash = crypto
      .createHmac('sha256', serviceRoleKey)
      .update(ip)
      .digest('hex');
    let supabase;
    try {
      supabase = makeClient(supabaseUrl, serviceRoleKey, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
    } catch (error) {
      logger.error('Complaint submission could not initialize its database client.');
      return sendJson(res, 503, { error: 'Complaint submission is temporarily unavailable.' });
    }

    let rateLimit;
    try {
      rateLimit = await supabase.rpc('consume_complaint_submission_rate_limit', {
        p_identifier_hash: identifierHash,
      });
    } catch (error) {
      logger.error('Complaint submission rate-limit request failed.');
      return sendJson(res, 503, { error: 'Complaint submission is temporarily unavailable.' });
    }
    if (rateLimit.error) {
      logger.error('Complaint submission rate-limit check failed:', rateLimit.error.code || 'unknown error');
      return sendJson(res, 503, { error: 'Complaint submission is temporarily unavailable.' });
    }
    if (typeof rateLimit.data !== 'boolean') {
      logger.error('Complaint submission rate-limit check returned an invalid result.');
      return sendJson(res, 503, { error: 'Complaint submission is temporarily unavailable.' });
    }
    if (!rateLimit.data) {
      return sendJson(res, 429, { error: 'Too many submissions. Please try again later.' });
    }

    const submission = validateSubmission(parsedBody.value);
    if (!submission.ok) {
      return sendJson(res, 400, {
        error: 'Please correct the highlighted fields.',
        fields: submission.errors,
      });
    }

    const referenceNumber = generateReferenceNumber();
    let complaintResult;
    try {
      complaintResult = await supabase.rpc('create_complaint_submission', {
        p_reference_number: referenceNumber,
        p_full_name: submission.value.fullName,
        p_phone: submission.value.phone,
        p_email: submission.value.email,
        p_category: submission.value.category,
        p_description: submission.value.description,
        p_location: submission.value.location,
        p_attachment_path: null,
      });
    } catch (error) {
      logger.error('Complaint submission database request failed.');
      return sendJson(res, 503, { error: 'We could not save your complaint. Please try again.' });
    }
    if (complaintResult.error) {
      logger.error('Complaint submission database request failed:', complaintResult.error.code || 'unknown error');
      return sendJson(res, 503, { error: 'We could not save your complaint. Please try again.' });
    }

    const complaint = Array.isArray(complaintResult.data) ? complaintResult.data[0] : null;
    if (!complaint?.complaint_id || complaint.reference_number !== referenceNumber) {
      logger.error('Complaint submission database request returned an invalid result.');
      return sendJson(res, 503, { error: 'We could not confirm your complaint was saved. Please contact the service team before retrying.' });
    }

    try {
      const classification = await classifyWithGemini(submission.value, env);
      let recommendedDepartmentId = null;
      if (classification.departmentName !== 'Other / Manual Review') {
        const department = await supabase
          .from('departments')
          .select('id')
          .eq('name', classification.departmentName)
          .eq('is_active', true)
          .single();
        if (!department.error && department.data) recommendedDepartmentId = department.data.id;
      }
      await supabase
        .from('complaints')
        .update({
          ai_recommended_department_id: recommendedDepartmentId,
          classification_status: classification.status,
          classification_confidence: classification.confidence || null,
          classification_explanation: classification.explanation,
          classified_at: new Date().toISOString(),
        })
        .eq('id', complaint.complaint_id);
    } catch (error) {
      logger.error('Complaint classification failed after submission; the complaint remains saved.');
    }

    let attachmentReceived = true;
    if (submission.value.attachment) {
      const { buffer, contentType: attachmentType, extension } = submission.value.attachment;
      const attachmentPath = `${referenceNumber}/${crypto.randomUUID()}.${extension}`;
      let upload;
      let uploadMayExist = false;
      try {
        upload = await supabase.storage
          .from('complaint-attachments')
          .upload(attachmentPath, buffer, {
            contentType: attachmentType,
            upsert: false,
          });
        uploadMayExist = Boolean(upload?.data);
      } catch (error) {
        logger.error('Complaint attachment upload request failed.');
        uploadMayExist = true;
        attachmentReceived = false;
      }

      if (upload?.error) {
        logger.error('Complaint attachment upload failed:', upload.error.name || 'unknown error');
        attachmentReceived = false;
      } else if (upload?.data) {
        let update;
        try {
          update = await supabase
            .from('complaints')
            .update({ attachment_path: attachmentPath })
            .eq('id', complaint.complaint_id);
        } catch (error) {
          logger.error('Complaint attachment record update failed.');
          attachmentReceived = false;
        }

        if (update?.error) {
          logger.error('Complaint attachment record update failed:', update.error.code || 'unknown error');
          attachmentReceived = false;
        }
      } else {
        attachmentReceived = false;
      }
      if (!attachmentReceived && uploadMayExist) {
        try {
          const removal = await supabase.storage
            .from('complaint-attachments')
            .remove([attachmentPath]);
          if (removal.error) logger.error('Unattached complaint file cleanup failed.');
        } catch (error) {
          logger.error('Unattached complaint file cleanup request failed.');
        }
      }
    }

    return sendJson(res, 201, {
      referenceNumber,
      status: 'submitted',
      attachmentReceived,
    });
  };
}

const handler = createHandler();
handler.createHandler = createHandler;
handler.requestIp = requestIp;
module.exports = handler;
module.exports.config = {
  api: {
    bodyParser: {
      sizeLimit: '3mb',
    },
  },
};
