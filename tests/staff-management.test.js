const test = require('node:test');
const assert = require('node:assert/strict');
const loginHandler = require('../api/staff/login');
const staffHandler = require('../api/staff/complaints');
const managementHandler = require('../api/management/summary');
const classificationHandler = require('../api/management/classify');
const { classifyComplaint } = require('../lib/complaintClassification');
const { classifyWithGemini } = require('../lib/geminiClassification');
const faqHandler = require('../api/complaints/faq');
const fs = require('node:fs');
const path = require('node:path');

function makeResponse() {
  return {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.payload = payload; return this; },
  };
}

test('staff login requires credentials and configuration', async () => {
  const handler = loginHandler.createHandler({ env: {} });
  const response = makeResponse();
  await handler({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: {},
  }, response);
  assert.equal(response.statusCode, 400);
});

test('staff complaints reject unauthenticated requests', async () => {
  const handler = staffHandler.createHandler({
    auth: async () => ({ error: 'authentication', status: 401 }),
  });
  const response = makeResponse();
  await handler({ method: 'GET', headers: {} }, response);
  assert.equal(response.statusCode, 401);
  assert.match(response.payload.error, /Authentication/);
});

test('staff complaints reject management users', async () => {
  const handler = staffHandler.createHandler({
    auth: async () => ({ role: 'management', departmentId: null, supabase: {} }),
  });
  const response = makeResponse();
  await handler({ method: 'GET', headers: {} }, response);
  assert.equal(response.statusCode, 403);
});

test('management summary rejects staff users', async () => {
  const handler = managementHandler.createHandler({
    auth: async () => ({ role: 'staff', departmentId: 'department-id', supabase: {} }),
  });
  const response = makeResponse();
  await handler({ method: 'GET', headers: {} }, response);
  assert.equal(response.statusCode, 403);
});

test('classification uses approved category with high confidence', () => {
  const result = classifyComplaint({
    category: 'Roads and Drainage',
    description: 'A damaged bridge',
  });
  assert.equal(result.departmentName, 'Roads and Drainage');
  assert.equal(result.status, 'succeeded');
  assert.ok(result.confidence >= 0.9);
});

test('classification sends ambiguous complaints to manual review', () => {
  const result = classifyComplaint({
    category: 'Other / Manual Review',
    description: 'A clinic is beside a blocked road',
  });
  assert.equal(result.departmentName, 'Other / Manual Review');
  assert.equal(result.status, 'low_confidence');
});

test('classification endpoint rejects unauthenticated requests', async () => {
  const handler = classificationHandler.createHandler({
    auth: async () => ({ error: 'authentication', status: 401 }),
  });
  const response = makeResponse();
  await handler({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: { complaintId: 'complaint-id' },
  }, response);
  assert.equal(response.statusCode, 401);
});

test('Gemini failure safely falls back to human review rules', async () => {
  const result = await classifyWithGemini(
    { category: 'Roads and Drainage', description: 'Blocked drain', location: 'Accra' },
    { GEMINI_API_KEY: 'test-key' },
    async () => ({ ok: false, status: 500 }),
  );
  assert.equal(result.status, 'failed');
  assert.match(result.explanation, /human review/);
  assert.ok(['Roads and Drainage', 'Other / Manual Review'].includes(result.departmentName));
});

test('verified FAQ returns published knowledge and source', async () => {
  const handler = faqHandler.createHandler({
    makeClient: () => ({
      from() {
        return {
          select() {
            return this;
          },
          eq() {
            return this;
          },
          not() {
            return this;
          },
          async limit() {
            return {
              data: [{
                question: 'How do I request waste collection?',
                answer: 'Contact the Waste Management department for approved guidance.',
                source_title: 'Assembly public notice',
                source_url: 'https://example.gov.gh/service',
              }],
              error: null,
            };
          },
        };
      },
    }),
    env: {
      SUPABASE_URL: 'https://project.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'server-only-test-key',
    },
  });
  const response = makeResponse();
  await handler({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: { question: 'waste collection' },
  }, response);
  assert.equal(response.statusCode, 200);
  assert.equal(response.payload.verified, true);
  assert.equal(response.payload.sources[0].title, 'Assembly public notice');
});

test('unauthorised staff cannot reassign complaints', async () => {
  const handler = staffHandler.createHandler({
    auth: async () => ({
      role: 'staff',
      departmentId: 'department-a',
      canReassign: false,
      userId: 'staff-user',
      supabase: {
        from() {
          return {
            select() { return this; },
            eq() { return this; },
            single: async () => ({ data: { id: 'complaint-id' }, error: null }),
          };
        },
      },
    }),
  });
  const response = makeResponse();
  await handler({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: {
      complaintId: 'complaint-id',
      status: 'acknowledged',
      departmentId: 'department-b',
    },
  }, response);
  assert.equal(response.statusCode, 403);
});

test('database schema enables RLS and reassignment permission', () => {
  const schema = fs.readFileSync(
    path.join(__dirname, '..', 'supabase', 'schema.sql'),
    'utf8',
  );
  assert.match(schema, /alter table public\.citizens enable row level security/);
  assert.match(schema, /alter table public\.complaints enable row level security/);
  assert.match(schema, /can_reassign_complaints/);
  assert.match(schema, /complaints_authorized_staff_reassign/);
});
