import AsyncStorage from '@react-native-async-storage/async-storage';
import type { KioskEmployee } from '@horaires/shared-types';

// Dernier annuaire du site reçu (noms seulement — ce que la tablette affiche
// déjà à tout le monde) : hors connexion, il permet de choisir son nom pour le
// PIN et de saluer par son nom un employé qui scanne son QR.
const KEY = 'horaires_pos_employees';

let memory: KioskEmployee[] | null = null;

export async function saveEmployees(employees: KioskEmployee[]): Promise<void> {
  memory = employees;
  await AsyncStorage.setItem(KEY, JSON.stringify(employees)).catch(() => {});
}

export async function loadEmployees(): Promise<KioskEmployee[] | null> {
  if (memory) return memory;
  const raw = await AsyncStorage.getItem(KEY).catch(() => null);
  if (!raw) return null;
  try {
    memory = JSON.parse(raw) as KioskEmployee[];
    return memory;
  } catch {
    return null;
  }
}

export async function employeeName(userId: string | undefined): Promise<string | null> {
  if (!userId) return null;
  const employee = (await loadEmployees())?.find((e) => e.id === userId);
  return employee ? `${employee.firstName} ${employee.lastName}` : null;
}

export async function clearEmployees(): Promise<void> {
  memory = null;
  await AsyncStorage.removeItem(KEY).catch(() => {});
}
