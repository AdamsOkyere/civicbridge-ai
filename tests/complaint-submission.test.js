const test = require('node:test');
const assert = require('node:assert/strict');
const submitHandler = require('../api/complaints/submit');
const trackHandler = require('../api/complaints/track');
const {
  generateReferenceNumber,
  validateSubmission,
} = require('../lib/complaintSubmission');

const validSubmission = {
  fullName: 'Ama Mensah',
  phone: '+233 20 123 4567',
  email: '',
  category: 'Roads and Drainage',
  description: 'A drain is blocked near the community centre.',
  location: 'North Ridge',
};

function makeRequest(overrides = {}) {
  return {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-forwarded-for': '203.0.113.15',
      'content-length': '300',
    },
    body: validSubmission,
    ...overrides,
  };
}

function makeResponse() {
  return {
    headers: {},
    setHeader(name, value) {
      this.headers[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.payload = payload;
      return this;
    },
  };
}

function makeSupabase({
  allowed = true,
  submissionError = null,
  uploadError = null,
  updateError = null,
} = {}) {
  const calls = [];
  const client = {
    async rpc(name, args) {
      calls.push({ name, args });
      if (name === 'consume_complaint_submission_rate_limit') {
        return { data: allowed, error: null };
      }
      if (submissionError) return { data: null, error: submissionError };
      return {
        data: [{ complaint_id: 'complaint-id', reference_number: args.p_reference_number }],
        error: null,
      };
    },
    storage: {
      from(bucket) {
        return {
          async upload(path, buffer, options) {
            calls.push({ bucket, path, buffer, options });
            return uploadError
              ? { data: null, error: uploadError }
              : { data: { path }, error: null };
          },
          async remove(paths) {
            calls.push({ bucket, paths });
            return { data: paths, error: null };
          },
        };
      },
    },
    from(table) {
      return {
        update(values) {
          return {
            async eq(column, value) {
              calls.push({ table, values, column, value });
              return { data: null, error: updateError };
            },
          };
        },
      };
    },
  };
  return { client, calls };
}

function buildHandler(supabase, env = {
  SUPABASE_URL: 'https://project.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'server-only-test-key',
}) {
  return submitHandler.createHandler({
    env,
    makeClient: () => supabase.client,
    logger: { error() {} },
  });
}

test('reference numbers use an unpredictable fixed format', () => {
  const first = generateReferenceNumber();
  const second = generateReferenceNumber();
  assert.match(first, /^CB-[A-F0-9]{24}$/);
  assert.notEqual(first, second);
});

test('submission validation accepts either contact method and trims text', () => {
  const result = validateSubmission({
    ...validSubmission,
    fullName: '  Ama Mensah  ',
    phone: '',
    email: 'ama@example.com',
  });
  assert.equal(result.ok, true);
  assert.equal(result.value.fullName, 'Ama Mensah');
  assert.equal(result.value.email, 'ama@example.com');
});

test('submission validation rejects missing contact details and unknown categories', () => {
  const result = validateSubmission({
    ...validSubmission,
    phone: '',
    category: 'Unapproved Department',
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.contact);
  assert.ok(result.errors.category);
});

test('submission validation rejects attachments with mismatched content', () => {
  const result = validateSubmission({
    ...validSubmission,
    attachment: {
      contentType: 'image/png',
      dataBase64: Buffer.from('%PDF-1.4').toString('base64'),
    },
  });
  assert.equal(result.ok, false);
  assert.match(result.errors.attachment, /does not match/);
});

test('non-POST requests are rejected without accessing Supabase', async () => {
  const supabase = makeSupabase();
  const handler = buildHandler(supabase);
  const response = makeResponse();
  await handler(makeRequest({ method: 'GET' }), response);
  assert.equal(response.statusCode, 405);
  assert.equal(response.headers.Allow, 'POST');
  assert.equal(supabase.calls.length, 0);
});

test('valid complaint submission returns only a reference and public status', async () => {
  const supabase = makeSupabase();
  const handler = buildHandler(supabase);
  const response = makeResponse();
  await handler(makeRequest(), response);
  assert.equal(response.statusCode, 201);
  assert.match(response.payload.referenceNumber, /^CB-[A-F0-9]{24}$/);
  assert.equal(response.payload.status, 'submitted');
  assert.equal(response.payload.attachmentReceived, true);
  assert.equal(JSON.stringify(response.payload).includes(validSubmission.fullName), false);
  assert.equal(supabase.calls[1].name, 'create_complaint_submission');
  assert.equal(supabase.calls[1].args.p_full_name, validSubmission.fullName);
});

test('rate-limited submissions do not create complaints', async () => {
  const supabase = makeSupabase({ allowed: false });
  const handler = buildHandler(supabase);
  const response = makeResponse();
  await handler(makeRequest(), response);
  assert.equal(response.statusCode, 429);
  assert.equal(supabase.calls.length, 1);
});

test('missing server configuration fails explicitly', async () => {
  const supabase = makeSupabase();
  const handler = buildHandler(supabase, {});
  const response = makeResponse();
  await handler(makeRequest(), response);
  assert.equal(response.statusCode, 503);
  assert.equal(supabase.calls.length, 0);
});

test('an attachment upload failure does not discard the saved complaint', async () => {
  const supabase = makeSupabase({ uploadError: { name: 'StorageError' } });
  const handler = buildHandler(supabase);
  const response = makeResponse();
  const body = {
    ...validSubmission,
    attachment: {
      contentType: 'application/pdf',
      dataBase64: Buffer.from('%PDF-1.4 test').toString('base64'),
    },
  };
  await handler(makeRequest({ body }), response);
  assert.equal(response.statusCode, 201);
  assert.equal(response.payload.attachmentReceived, false);
  assert.equal(supabase.calls.some((call) => call.name === 'create_complaint_submission'), true);
});

test('a valid attachment is uploaded to private storage and linked to its complaint', async () => {
  const supabase = makeSupabase();
  const handler = buildHandler(supabase);
  const response = makeResponse();
  const body = {
    ...validSubmission,
    attachment: {
      contentType: 'application/pdf',
      dataBase64: Buffer.from('%PDF-1.4 test').toString('base64'),
    },
  };
  await handler(makeRequest({ body }), response);
  const upload = supabase.calls.find((call) => call.bucket === 'complaint-attachments' && call.buffer);
  const link = supabase.calls.find((call) => call.table === 'complaints');
  assert.equal(response.statusCode, 201);
  assert.equal(response.payload.attachmentReceived, true);
  assert.match(upload.path, /^CB-[A-F0-9]{24}\/[0-9a-f-]+\.pdf$/);
  assert.equal(upload.options.upsert, false);
  assert.equal(link.values.attachment_path, upload.path);
});

test('invalid input does not create a complaint', async () => {
  const supabase = makeSupabase();
  const handler = buildHandler(supabase);
  const response = makeResponse();
  await handler(makeRequest({ body: { ...validSubmission, email: '', phone: '' } }), response);
  assert.equal(response.statusCode, 400);
  assert.ok(response.payload.fields.contact);
  assert.equal(supabase.calls.some((call) => call.name === 'create_complaint_submission'), false);
});

test('tracking rejects an invalid reference before querying Supabase', async () => {
  const supabase = makeSupabase();
  const handler = trackHandler.createHandler({
    makeClient: () => supabase.client,
    env: {
      SUPABASE_URL: 'https://project.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'server-only-test-key',
    },
    logger: { error() {} },
  });
  const response = makeResponse();
  await handler(makeRequest({ method: 'POST', body: { referenceNumber: 'invalid' } }), response);
  assert.equal(response.statusCode, 400);
  assert.equal(supabase.calls.length, 0);
});

test('tracking returns only public complaint status fields', async () => {
  const calls = [];
  const supabase = {
    async rpc(name, args) {
      calls.push({ name, args });
      return {
        data: [{
          reference_number: 'CB-' + 'A'.repeat(24),
          category: 'Roads and Drainage',
          location: 'North Ridge',
          status: 'in_progress',
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-02T00:00:00Z',
          history: [{ status: 'in_progress', public_update: 'The team is reviewing the issue.', created_at: '2026-01-02T00:00:00Z' }],
        }],
        error: null,
      };
    },
  };
  const handler = trackHandler.createHandler({
    makeClient: () => supabase,
    env: {
      SUPABASE_URL: 'https://project.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'server-only-test-key',
    },
    logger: { error() {} },
  });
  const response = makeResponse();
  const referenceNumber = 'CB-' + 'A'.repeat(24);
  await handler(makeRequest({ body: { referenceNumber } }), response);
  assert.equal(response.statusCode, 200);
  assert.equal(response.payload.referenceNumber, referenceNumber);
  assert.equal(response.payload.status, 'in_progress');
  assert.equal(JSON.stringify(response.payload).includes('fullName'), false);
  assert.equal(calls[0].name, 'track_complaint');
});
