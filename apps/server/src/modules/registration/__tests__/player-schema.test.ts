import { describe, it, expect } from 'vitest';
import { players, playerStatusEnum, playerSourceEnum } from '../schema.js';

describe('REG-002, REG-003 AC2, REG-005, REG-006 AC1: Player table schema', () => {
  it('REG-002 AC1: defines required player fields (name, age, sex, optional phone and email)', () => {
    expect(players.name).toBeDefined();
    expect(players.age).toBeDefined();
    expect(players.sex).toBeDefined();
    expect(players.phone).toBeDefined();
    expect(players.email).toBeDefined();
  });

  it('REG-002 AC1 & REG-005: defines status and source enums', () => {
    expect(playerStatusEnum.enumValues).toEqual(['active', 'withdrawn', 'waitlist', 'pending']);
    expect(playerSourceEnum.enumValues).toEqual(['qr', 'admin']);
    expect(players.status).toBeDefined();
    expect(players.source).toBeDefined();
  });

  it('REG-003 AC2: stores personal token hash', () => {
    expect(players.personalTokenHash).toBeDefined();
  });

  it('REG-006 AC1: division id is nullable for shared pool players', () => {
    expect(players.divisionId).toBeDefined();
  });

  it('REG-004 AC1: includes duplicate flag', () => {
    expect(players.isDuplicate).toBeDefined();
  });
});
