// État global partagé entre les pages
import { todayISO } from './ui.js';

export const state = {
  status: null, // /auth/status
  user: null,
  meta: null, // /meta
  date: todayISO(), // jour affiché dans le journal
};

// Repas par défaut selon l'heure
export function currentMeal() {
  const h = new Date().getHours() + new Date().getMinutes() / 60;
  if (h < 10.5) return 'breakfast';
  if (h < 15) return 'lunch';
  if (h < 18) return 'snack';
  return 'dinner';
}
