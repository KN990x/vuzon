import { expect, test } from 'vitest';
import { translateApiError } from './api-errors';
import { ApiError } from '../lib/api';
import { createTranslator } from './locale';

const en = createTranslator('en');
const es = createTranslator('es');

test('a known code is rendered in the active language, params included', () => {
  const err = {
    message: 'The alias a@example.com already exists.',
    code: 'rules.duplicate_alias',
    params: { alias: 'a@example.com' },
  };
  expect(translateApiError(en, err)).toBe('The alias a@example.com already exists.');
  expect(translateApiError(es, err)).toBe('El alias a@example.com ya existe.');
});

test('validation.invalid is expanded issue by issue', () => {
  const err = {
    message: 'Alias: …',
    code: 'validation.invalid',
    params: {
      issues: [
        { field: 'localPart', code: 'alias.empty' },
        { field: 'action', code: 'dest_email.invalid' },
      ],
    },
  };
  expect(translateApiError(en, err)).toBe(
    'Alias: the alias cannot be empty. Action: invalid destination email',
  );
  expect(translateApiError(es, err)).toBe(
    'Alias: el alias no puede estar vacío. Acción: email de destino inválido',
  );
});

test('validation.invalid with no usable issues falls back to the generic message', () => {
  expect(translateApiError(es, { code: 'validation.invalid', params: { issues: [] } })).toBe(
    'Datos no válidos',
  );
});

// A code shipped by a newer server must degrade to readable prose, never to a blank.
test('an unknown code falls back to the English text the server sent', () => {
  expect(translateApiError(es, { message: 'Something novel', code: 'brand.new' })).toBe(
    'Something novel',
  );
});

test('an error with neither code nor message gets the generic copy', () => {
  expect(translateApiError(en, {})).toBe('Something went wrong');
  expect(translateApiError(es, null)).toBe('Algo ha fallado');
});

test('non-primitive params are dropped instead of rendering [object Object]', () => {
  const err = {
    message: 'fallback',
    code: 'dest.unknown',
    params: { email: { nested: true } },
  };
  expect(translateApiError(en, err)).toContain('{email}');
});

// A dead connection reached the dashboard as the browser's raw English string ("Failed to
// fetch"), which is neither translated nor consistent between browsers.
test('a fetch that never reached the server gets the panel network message', () => {
  const offline = new ApiError('Could not reach the server', 0, { code: 'client.network' });
  expect(translateApiError(en, offline)).toBe('Could not reach the server. Check your connection.');
  expect(translateApiError(es, offline)).toBe('No se pudo conectar con el servidor. Comprueba tu conexión.');
});

test('a TypeError from a bug is not a dead connection, and its internals are not shown', () => {
  expect(translateApiError(en, new TypeError("Cannot read properties of undefined (reading 'id')"))).toBe(
    translateApiError(en, {}),
  );
});
