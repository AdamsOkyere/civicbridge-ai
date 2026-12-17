const crypto = require('node:crypto');

const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024;
const MAX_REQUEST_BYTES = 3 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Map([
  ['application/pdf', { extension: 'pdf', signature: (buffer) => buffer.subarray(0, 5).toString() === '%PDF-' }],
  ['image/jpeg', { extension: 'jpg', signature: (buffer) => buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff }],
  ['image/png', { extension: 'png', signature: (buffer) => buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) }],
]);

const APPROVED_CATEGORIES = new Set([
  'Waste Management',
  'Works and Physical Planning',
  'Revenue and Finance',
  'Social Welfare',
  'Environmental Health',
  'Public Health',
  'Roads and Drainage',
  'Administration',
  'Other / Manual Review',
]);

function generateReferenceNumber() {
  return `CB-${crypto.randomBytes(12).toString('hex').toUpperCase()}`;
}

function readText(input, field, maxLength, errors, required = true) {
  const raw = input[field];
  if (raw === undefined || raw === null || raw === '') {
    if (required) errors[field] = 'This field is required.';
    return '';
  }
  if (typeof raw !== 'string') {
    errors[field] = 'Enter text for this field.';
    return '';
  }

  const value = raw.trim();
  if (required && value.length === 0) errors[field] = 'This field is required.';
  if (value.length > maxLength) errors[field] = `Use no more than ${maxLength} characters.`;
  return value;
}

function decodeAttachment(input) {
  if (input === undefined || input === null) return { value: null };
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { error: 'Choose a supported attachment.' };
  }

  const type = ALLOWED_MIME_TYPES.get(input.contentType);
  if (!type || typeof input.dataBase64 !== 'string') {
    return { error: 'Use a PDF, PNG or JPEG attachment.' };
  }

  const encoded = input.dataBase64;
  const maxEncodedLength = Math.ceil(MAX_ATTACHMENT_BYTES / 3) * 4;
  if (
    encoded.length === 0
    || encoded.length > maxEncodedLength
    || encoded.length % 4 !== 0
    || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)
  ) {
    return { error: 'The attachment is invalid or larger than 2 MB.' };
  }

  const buffer = Buffer.from(encoded, 'base64');
  if (
    buffer.length === 0
    || buffer.length > MAX_ATTACHMENT_BYTES
    || buffer.toString('base64') !== encoded
    || !type.signature(buffer)
  ) {
    return { error: 'The attachment does not match its supported file type.' };
  }

  return { value: { buffer, contentType: input.contentType, extension: type.extension } };
}

function validateSubmission(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: { form: 'Enter the complaint details.' } };
  }

  const errors = {};
  const fullName = readText(input, 'fullName', 200, errors);
  const phone = readText(input, 'phone', 32, errors, false);
  const email = readText(input, 'email', 320, errors, false);
  const category = readText(input, 'category', 120, errors);
  const description = readText(input, 'description', 10000, errors);
  const location = readText(input, 'location', 500, errors);

  if (phone && (!/^[0-9+().\-\s]{5,32}$/.test(phone) || !/\d/.test(phone))) {
    errors.phone = 'Enter a valid phone number.';
  }
  if (email && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 320)) {
    errors.email = 'Enter a valid email address.';
  }
  if (!phone && !email) errors.contact = 'Enter a phone number or email address.';
  if (category && !APPROVED_CATEGORIES.has(category)) {
    errors.category = 'Choose one of the listed service areas.';
  }

  const attachment = decodeAttachment(input.attachment);
  if (attachment.error) errors.attachment = attachment.error;
  if (Object.keys(errors).length > 0) return { ok: false, errors };

  return {
    ok: true,
    value: { fullName, phone, email, category, description, location, attachment: attachment.value },
  };
}

module.exports = {
  ALLOWED_MIME_TYPES,
  APPROVED_CATEGORIES,
  MAX_ATTACHMENT_BYTES,
  MAX_REQUEST_BYTES,
  decodeAttachment,
  generateReferenceNumber,
  validateSubmission,
};
