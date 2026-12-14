import { describe, expect, it } from 'vitest';
import * as rules from './index';

describe('PLT-009 AC1: @tournaments/rules Vitest setup', () => {
  it('PLT-009 AC1: runs tests in packages/rules', () => {
    expect(rules).toBeDefined();
  });
});
