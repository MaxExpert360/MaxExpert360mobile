import fs from 'fs';
import path from 'path';

export interface AdminBookingSettings {
  workerCount: number;
  updatedAt?: string;
}

const MIN_WORKER_COUNT = 1;
const MAX_WORKER_COUNT = 10;

export function sanitizeWorkerCount(raw: unknown, fallback = 1): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  const floored = Math.floor(num);
  if (floored < MIN_WORKER_COUNT) return MIN_WORKER_COUNT;
  if (floored > MAX_WORKER_COUNT) return MAX_WORKER_COUNT;
  return floored;
}

export class AdminSettingsService {
  private storageFilePath: string;
  private cachedSettings: AdminBookingSettings | null = null;

  constructor() {
    const dataDir = path.join(process.cwd(), 'data');
    if (!fs.existsSync(dataDir)) {
      try {
        fs.mkdirSync(dataDir, { recursive: true });
      } catch (err) {
        console.warn('[AdminSettings] Could not create data dir:', err);
      }
    }
    this.storageFilePath = path.join(dataDir, 'admin_settings.json');
  }

  private getEnvDefaultWorkerCount(): number {
    const envRaw = process.env.INTERNAL_WORKER_COUNT?.trim() || process.env.WORKER_COUNT?.trim();
    if (!envRaw) return 1;
    return sanitizeWorkerCount(envRaw, 1);
  }

  public getSettings(): AdminBookingSettings {
    if (this.cachedSettings) {
      return { ...this.cachedSettings };
    }

    try {
      if (fs.existsSync(this.storageFilePath)) {
        const raw = fs.readFileSync(this.storageFilePath, 'utf-8');
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && parsed.workerCount !== undefined) {
          this.cachedSettings = {
            workerCount: sanitizeWorkerCount(parsed.workerCount, this.getEnvDefaultWorkerCount()),
            updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : undefined
          };
          return { ...this.cachedSettings };
        }
      }
    } catch (err) {
      console.warn('[AdminSettings] Could not read admin_settings.json:', err);
    }

    const initial: AdminBookingSettings = {
      workerCount: this.getEnvDefaultWorkerCount()
    };
    this.cachedSettings = initial;
    return { ...initial };
  }

  public getWorkerCount(): number {
    return this.getSettings().workerCount;
  }

  public updateWorkerCount(nextWorkerCount: unknown): AdminBookingSettings {
    const cleanCount = sanitizeWorkerCount(nextWorkerCount, 1);
    const nextSettings: AdminBookingSettings = {
      workerCount: cleanCount,
      updatedAt: new Date().toISOString()
    };
    this.cachedSettings = nextSettings;
    try {
      fs.writeFileSync(this.storageFilePath, JSON.stringify(nextSettings, null, 2), {
        encoding: 'utf-8',
        mode: 0o600
      });
    } catch (err) {
      console.warn('[AdminSettings] Could not persist admin_settings.json:', err);
    }
    return { ...nextSettings };
  }
}

export const adminSettingsService = new AdminSettingsService();
