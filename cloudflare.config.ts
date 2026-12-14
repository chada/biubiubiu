import { bindings, defineConfig, exports, triggers } from 'cf/config';
import { localDatabaseId, settings } from './scripts/settings.mjs';

export default defineConfig(({ mode }) => {
  const personal = mode === 'test' ? undefined : settings();
  const name = personal?.name ?? 'biubiubiu';
  const databaseId = personal?.databaseId ?? (mode === 'development' ? localDatabaseId : undefined);
  const vars: Record<string, ReturnType<typeof bindings.text>> = {};
  for (const [key, value] of Object.entries(personal?.vars ?? {})) vars[key] = bindings.text(value);

  return {
    worker: {
      name,
      compatibilityDate: personal?.compatibilityDate ?? '2026-09-01',
      compatibilityFlags: ['nodejs_compat'],
      entrypoint: './workers/app.ts',
      domains: personal?.domains ?? [],
      triggers: [
        triggers.scheduled({ schedule: '* * * * *' }),
        triggers.scheduled({ schedule: '17 * * * *' }),
      ],
      env: {
        ...vars,
        DB: bindings.d1(databaseId ? { id: databaseId } : { name: 'biubiubiu-db' }),
        AUTH_LIMITER: bindings.rateLimit({ namespace: '4101', simple: { limit: 10, period: 60 } }),
        SEND_LIMITER: bindings.rateLimit({ namespace: '4102', simple: { limit: 60, period: 60 } }),
        ACCOUNT_LIMITER: bindings.rateLimit({ namespace: '4103', simple: { limit: 10, period: 60 } }),
        RECOVERY_LIMITER: bindings.rateLimit({ namespace: '4104', simple: { limit: 3, period: 60 } }),
        QUESTION_WAITER: bindings.durableObject({ worker: name, exportName: 'QuestionWaiter' }),
        ...(personal?.email ? { EMAIL: bindings.sendEmail() } : {}),
      },
      exports: { QuestionWaiter: exports.durableObject({ storage: 'sqlite' }) },
    },
  };
});
