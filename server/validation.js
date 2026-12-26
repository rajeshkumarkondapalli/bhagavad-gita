class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
  }
}

function str(value, field, { required = false, max = 500 } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw new ValidationError(`${field} is required`);
    return '';
  }
  if (typeof value !== 'string') throw new ValidationError(`${field} must be a string`);
  const trimmed = value.trim();
  if (required && !trimmed) throw new ValidationError(`${field} is required`);
  if (trimmed.length > max) throw new ValidationError(`${field} must be at most ${max} characters`);
  return trimmed;
}

function date(value, field) {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
    throw new ValidationError(`${field} must be a valid date/time`);
  }
  return new Date(value).toISOString();
}

function httpUrl(value, field) {
  const raw = str(value, field, { required: true, max: 2000 });
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new ValidationError(`${field} must be a valid URL`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ValidationError(`${field} must be an http(s) link`);
  }
  return url.toString();
}

function oneOf(value, field, options) {
  if (!options.includes(value)) {
    throw new ValidationError(`${field} must be one of: ${options.join(', ')}`);
  }
  return value;
}

function int(value, field, { min = 0, max = 100 } = {}) {
  if (value === undefined || value === null || value === '') return min;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new ValidationError(`${field} must be a whole number between ${min} and ${max}`);
  }
  return n;
}

export { ValidationError, str, date, httpUrl, oneOf, int };
