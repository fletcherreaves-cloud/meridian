// @ts-nocheck
import { describe, it, expect } from 'vitest';
import { excludeTestProfiles } from '../lib/supabase.js';

describe('excludeTestProfiles (Time Off hides the owner\'s test logins)', () => {
  const rows = [
    { id: 'real-1', name: 'Real Person', is_test: false },
    { id: 'test-1', name: 'Test Person', is_test: true },
    { id: 'real-2', name: 'Other Real', is_test: null },
  ];
  it('drops test accounts for everyone else', () => {
    expect(excludeTestProfiles(rows, 'real-1').map(r => r.id)).toEqual(['real-1', 'real-2']);
  });
  it('a test account still sees itself', () => {
    expect(excludeTestProfiles(rows, 'test-1').map(r => r.id)).toEqual(['real-1', 'test-1', 'real-2']);
  });
  it('signed out or empty input is safe', () => {
    expect(excludeTestProfiles(rows, null).map(r => r.id)).toEqual(['real-1', 'real-2']);
    expect(excludeTestProfiles(null, 'x')).toEqual([]);
  });
});
