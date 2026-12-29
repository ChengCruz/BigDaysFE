// src/utils/budgetStorage.ts
// Helper functions for storing the event budget amount in localStorage
// NOTE: Used as backward compatibility fallback while backend is being updated
// Once backend fully supports totalBudget field, this will only serve as cache/fallback

import { reportError } from './errorReporting';

// Key prefix kept as "wallet-budget-" so existing users' cached values stay readable.
const BUDGET_KEY_PREFIX = 'wallet-budget-';

// localStorage throws in some private-browsing modes and when the quota is full.
// The budget still comes from the backend, so these are warnings, not errors.

export const saveBudget = (walletGuid: string, budget: number): void => {
  try {
    localStorage.setItem(`${BUDGET_KEY_PREFIX}${walletGuid}`, budget.toString());
  } catch (error) {
    reportError(error, { source: 'budget_storage', level: 'warning', tags: { op: 'save' } });
  }
};

export const getBudget = (walletGuid: string): number | null => {
  try {
    const budgetStr = localStorage.getItem(`${BUDGET_KEY_PREFIX}${walletGuid}`);
    if (budgetStr === null) return null;
    
    const budget = parseFloat(budgetStr);
    return isNaN(budget) ? null : budget;
  } catch (error) {
    reportError(error, { source: 'budget_storage', level: 'warning', tags: { op: 'read' } });
    return null;
  }
};

export const removeBudget = (walletGuid: string): void => {
  try {
    localStorage.removeItem(`${BUDGET_KEY_PREFIX}${walletGuid}`);
  } catch (error) {
    reportError(error, { source: 'budget_storage', level: 'warning', tags: { op: 'remove' } });
  }
};

export const hasBudget = (walletGuid: string): boolean => {
  return getBudget(walletGuid) !== null;
};
