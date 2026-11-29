/**
 * Pure, DOM-free helpers behind the Phase 3 interaction layer (modal/dialog + toast variants +
 * schema-driven run-tool form). No imports from core.js, no localStorage/document access, so the
 * logic is unit-testable directly under the plain Node test env. The DOM-bound wiring lives in
 * modal.js (built with h()) and is covered by source-level guards in the tests.
 */

// ---- toast variants ---------------------------------------------------------
/** The supported toast variants (distinct styling + semantics). */
export const TOAST_VARIANTS = ['success', 'error', 'info'];

/**
 * Normalise a toast variant. Back-compat: a boolean (the old `isError` second arg) maps to
 * 'error'/'info'; an unknown string falls back to 'info'.
 */
export function toastVariant(v) {
  if (v === true) return 'error';
  if (v === false || v === undefined || v === null) return 'info';
  return TOAST_VARIANTS.includes(v) ? v : 'info';
}

/** CSS class list for a toast of the given variant. */
export function toastVariantClass(v) {
  return `toast ${toastVariant(v)}`;
}

// ---- modal result resolution ------------------------------------------------
/** Resolve a confirm() dialog outcome to a boolean. */
export function confirmResult(action) {
  return action === 'ok';
}

/** Resolve a prompt() dialog outcome to the entered string, or null when cancelled. */
export function promptResult(action, value) {
  return action === 'ok' ? String(value ?? '') : null;
}

/**
 * Whether a typed danger-confirm input matches the required phrase. Comparison is trimmed and
 * case-sensitive (the user must type the exact name/keyword shown).
 */
export function dangerConfirmMatches(expected, typed) {
  return String(typed ?? '').trim() === String(expected ?? '').trim();
}

// ---- schema-driven run-tool form -------------------------------------------
/**
 * True when a tool's parameter schema cannot drive a typed form (missing, not an object, or no
 * properties) → the UI should fall back to a raw-JSON textarea.
 */
export function needsJsonFallback(schema) {
  if (!schema || typeof schema !== 'object') return true;
  const props = schema.properties;
  // An object schema with an (even empty) `properties` map is form-drivable: empty → a "no arguments"
  // form that submits {}. Only a missing/invalid properties map forces the raw-JSON textarea.
  return !props || typeof props !== 'object';
}

/** Map a single JSON-schema property to the input kind the form should render. */
export function fieldKind(prop) {
  if (!prop || typeof prop !== 'object') return 'string';
  if (Array.isArray(prop.enum) && prop.enum.length) return 'enum';
  const type = Array.isArray(prop.type) ? prop.type.find((x) => x !== 'null') : prop.type;
  if (type === 'boolean') return 'boolean';
  if (type === 'number') return 'number';
  if (type === 'integer') return 'integer';
  if (type === 'string') return 'string';
  // object / array / unknown → edited as JSON.
  if (type === 'object' || type === 'array') return 'json';
  return 'string';
}

/**
 * Turn a tool's parameter JSON-schema into an ordered list of field descriptors the form renders.
 * Returns null when the schema cannot drive a form (caller should use the JSON textarea fallback).
 */
export function schemaToFields(schema) {
  if (needsJsonFallback(schema)) return null;
  const required = new Set(Array.isArray(schema.required) ? schema.required : []);
  return Object.entries(schema.properties).map(([name, prop]) => ({
    name,
    kind: fieldKind(prop),
    required: required.has(name),
    description: prop && typeof prop === 'object' ? prop.description : undefined,
    enum: prop && Array.isArray(prop.enum) ? prop.enum.map((v) => String(v)) : undefined,
    default: prop && typeof prop === 'object' ? prop.default : undefined,
  }));
}

/**
 * Coerce a raw form value (string from <input>, or boolean from a checkbox) into the typed value
 * the API expects. Throws on an un-parseable number or JSON so the caller can surface the error.
 */
export function coerceValue(kind, raw) {
  switch (kind) {
    case 'boolean':
      return raw === true || raw === 'true';
    case 'number':
    case 'integer': {
      const n = kind === 'integer' ? parseInt(raw, 10) : Number(raw);
      if (Number.isNaN(n)) throw new Error(`invalid number: ${raw}`);
      return n;
    }
    case 'json':
      return JSON.parse(raw);
    case 'enum':
    case 'string':
    default:
      return String(raw);
  }
}

/** True when an optional, empty field value should be omitted from the args object. */
function isOmittable(kind, raw) {
  if (kind === 'boolean') return false; // a checkbox always contributes false/true
  return raw === undefined || raw === null || String(raw).trim() === '';
}

/**
 * Assemble the tool-args object from the field descriptors and a name→raw-value map. Empty optional
 * fields are omitted; required-but-empty fields throw; typed values are coerced. Pure and testable.
 */
export function buildToolArgs(fields, values) {
  const out = {};
  for (const f of fields) {
    const raw = values[f.name];
    if (isOmittable(f.kind, raw)) {
      if (f.required) throw new Error(`missing required field: ${f.name}`);
      continue;
    }
    out[f.name] = coerceValue(f.kind, raw);
  }
  return out;
}
